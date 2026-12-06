// Tokens remain in this page's memory only. Never persist them or send them to a MyNotes server.
window.myNotes = (() => {
    let token = null, expires = 0, generation = 0;
    const urls = new Set();
    const attachmentBlobs = new Map();
    const clientId = "326295053707-f40ph6e40br34gg6lmjrodghfsb80piv.apps.googleusercontent.com";
    function clearMedia() { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); attachmentBlobs.clear(); }
    function disconnect() { generation++; token = null; expires = 0; clearMedia(); }
    function connect() {
        disconnect();
        const current = generation;
        return new Promise((resolve, reject) => {
            if (!window.google?.accounts?.oauth2) return reject(new Error("Google sign-in is not loaded. Refresh and try again."));
            const client = google.accounts.oauth2.initTokenClient({
                client_id: clientId,
                scope: "https://www.googleapis.com/auth/drive.appdata",
                callback: response => {
                    if (current !== generation) return reject(new Error("Connection cancelled."));
                    if (response.error || !response.access_token) return reject(new Error("Google authorization was not granted."));
                    token = response.access_token;
                    expires = Date.now() + Number(response.expires_in || 3600) * 1000;
                    resolve(true);
                },
                error_callback: () => reject(new Error("Google sign-in was closed or blocked."))
            });
            client.requestAccessToken({prompt:"select_account"});
        });
    }
    async function request(path, method = "GET") {
        if (!token || Date.now() >= expires - 30000) throw new Error("Google session expired. Connect again.");
        const current = generation;
        const response = await fetch("https://www.googleapis.com/drive/v3/" + path, {
            method, headers: {Authorization: "Bearer " + token}, cache:"no-store", redirect:"error"
        });
        if (current !== generation) throw new Error("Session changed.");
        if (response.status === 401) throw new Error("Google session expired. Connect again.");
        if (!response.ok) throw new Error("Google Drive request failed (HTTP " + response.status + ").");
        return response;
    }
    async function account() {
        return (await (await request("about?fields=user(permissionId,emailAddress)")).json()).user;
    }
    async function list() {
        const files = []; let page = "";
        do {
            const q = new URLSearchParams({spaces:"appDataFolder",pageSize:"100",fields:"nextPageToken,files(id,name,size)"});
            if(page) q.set("pageToken",page);
            const result = await (await request("files?" + q)).json();
            files.push(...(result.files || [])); page = result.nextPageToken || "";
        } while(page);
        return files;
    }
    async function read(id) { return await (await request("files/" + encodeURIComponent(id) + "?alt=media")).text(); }
    async function attachment(id, hash, extension) {
        const current = generation;
        const bytes = await (await request("files/" + encodeURIComponent(id) + "?alt=media")).arrayBuffer();
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), x=>x.toString(16).padStart(2,"0")).join("");
        if (current !== generation) throw new Error("Session changed.");
        if(digest !== hash.toLowerCase()) throw new Error("Attachment integrity check failed.");
        const mime = {".jpg":"image/jpeg",".jpeg":"image/jpeg",".png":"image/png",".mp4":"video/mp4",".mov":"video/quicktime",".3gp":"video/3gpp"}[extension];
        if(!mime) throw new Error("Unsupported attachment.");
        const blob = new Blob([bytes],{type:mime});
        const url = URL.createObjectURL(blob); urls.add(url); attachmentBlobs.set(url,blob); return url;
    }
    function download(url, name) {
        if(!urls.has(url)) return;
        const a = document.createElement("a"); a.href=url; a.download=name; a.click();
    }
    function exportText(text, name) {
        const url=URL.createObjectURL(new Blob([text],{type:"application/json"}));
        urls.add(url); download(url,name);
    }
    // Build a fresh allowlisted DOM, never insert untrusted report HTML into the live page.
    function renderReport(element, html) {
        const template=document.createElement("template"); template.innerHTML=html || "";
        const allowed=new Set(["P","BR","DIV","SPAN","STRONG","B","EM","I","U","S","H1","H2","H3","H4","UL","OL","LI","BLOCKQUOTE","PRE","CODE","IMG","SUB","SUP"]);
        function copy(node, parent) {
            if(node.nodeType===3){parent.append(document.createTextNode(node.textContent));return;}
            if(node.nodeType!==1 || !allowed.has(node.tagName)) return;
            const el=document.createElement(node.tagName.toLowerCase());
            if(node.tagName==="IMG"){
                const src=node.getAttribute("src")||"";
                if(!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(src))return;
                el.src=src; el.alt="Embedded report image";
                const width=node.getAttribute("width");
                if(width && /^[1-9][0-9]{0,9}$/.test(width) && Number(width)<=2147483647)
                    el.width=Number(width);
            }
            for(const property of ["color","backgroundColor","textAlign"]) {
                const value=node.style[property];
                if(value && !/url|var|expression/i.test(value)) el.style[property]=value;
            }
            if(node.classList.contains("ql-font-serif")) el.style.fontFamily="Georgia, 'Times New Roman', serif";
            if(node.classList.contains("ql-font-monospace")) el.style.fontFamily="Monaco, 'Courier New', monospace";
            const size=node.style.fontSize;
            if(/^(14|16|18|24|28|32)px$/.test(size)) el.style.fontSize=size;
            for(const child of node.childNodes)copy(child,el);
            parent.append(el);
        }
        element.replaceChildren();
        for(const child of template.content.childNodes)copy(child,element);
    }
    function renderDrawing(canvas, json) {
        const d=JSON.parse(json || "[]");
        const strokes=Array.isArray(d)?d:(d.Strokes||d.strokes||[]);
        const w=Math.max(1,Number(d.Width||d.width||1000)), h=Math.max(1,Number(d.Height||d.height||750));
        const scale=Math.min(1600/Math.max(w,h),2);
        canvas.width=Math.max(1,Math.round(w*scale)); canvas.height=Math.max(1,Math.round(h*scale));
        const c=canvas.getContext("2d"); c.fillStyle="white";c.fillRect(0,0,canvas.width,canvas.height);
        const x=p=>Number(p.X??p.x)*canvas.width/1000, y=p=>Number(p.Y??p.y)*canvas.height/1000;
        for(const points of strokes){
            if(!points.length)continue; const p=points[0];
            let colour=p.Color||p.color||"#17375E"; if(/^#[0-9a-f]{8}$/i.test(colour))colour="#"+colour.slice(3)+colour.slice(1,3);
            c.strokeStyle=c.fillStyle=colour;c.lineWidth=Number(p.Size||p.size||3)*scale;c.lineCap=c.lineJoin="round";
            if(p.Text||p.text){c.font=(28*scale)+"px sans-serif";c.fillText(p.Text||p.text,x(p),y(p)+28*scale);continue;}
            c.beginPath();c.moveTo(x(p),y(p));for(const q of points.slice(1))c.lineTo(x(q),y(q));
            if(points.length===1){c.arc(x(p),y(p),c.lineWidth/2,0,Math.PI*2);c.fill();}else c.stroke();
        }
    }
    function saveBlob(blob,name) {
        const url=URL.createObjectURL(blob); urls.add(url); download(url,name);
        setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},60000);
    }
    function drawingBlob(json) {
        const canvas=document.createElement("canvas"); renderDrawing(canvas,json);
        return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Drawing export failed.")),"image/png"));
    }
    async function downloadDrawing(json,name) { saveBlob(await drawingBlob(json),name); }
    // Uncompressed ZIP: no external dependency or upload of private media.
    async function zip(entries,name,session=generation) {
        const parts=[], directory=[]; let offset=0, directorySize=0;
        const encoder=new TextEncoder();
        const table=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);return n>>>0;});
        if(entries.length>65535)throw new Error("Too many files for ZIP export.");
        for(const entry of entries) {
            const data=new Uint8Array(await entry.blob.arrayBuffer()), filename=encoder.encode(entry.name);
            if(offset+data.length+filename.length+30>0xffffffff)throw new Error("ZIP exceeds 4 GB.");
            let crc=0xffffffff; for(const b of data)crc=table[(crc^b)&255]^(crc>>>8);crc=(crc^0xffffffff)>>>0;
            const local=new Uint8Array(30+filename.length), l=new DataView(local.buffer);
            l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x800,true);
            l.setUint16(12,33,true);l.setUint32(14,crc,true);l.setUint32(18,data.length,true);l.setUint32(22,data.length,true);l.setUint16(26,filename.length,true);local.set(filename,30);
            const central=new Uint8Array(46+filename.length), c=new DataView(central.buffer);
            c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);
            c.setUint16(14,33,true);c.setUint32(16,crc,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,filename.length,true);c.setUint32(42,offset,true);central.set(filename,46);
            parts.push(local,data);directory.push(central);offset+=local.length+data.length;directorySize+=central.length;
        }
        if(offset+directorySize+22>0xffffffff)throw new Error("ZIP exceeds 4 GB.");
        const end=new Uint8Array(22), e=new DataView(end.buffer);
        e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);e.setUint32(12,directorySize,true);e.setUint32(16,offset,true);
        if(session !== generation) throw new Error("Session changed.");
        saveBlob(new Blob([...parts,...directory,end],{type:"application/zip"}),name);
    }
    async function downloadArchive(entries,name) {
        const items=[];
        for(const entry of entries) {
            if(!urls.has(entry.url))throw new Error("Attachment unavailable.");
            const blob=attachmentBlobs.get(entry.url);
            if(!blob)throw new Error("Attachment unavailable.");
            items.push({name:entry.name,blob});
        }
        await zip(items,name);
    }
    async function downloadAllDrawings(drawings) {
        const items=[];
        for(let i=0;i<drawings.length;i++)items.push({name:"drawing-"+(i+1)+".png",blob:await drawingBlob(drawings[i])});
        await zip(items,"drawings.zip");
    }
    async function completeBackup() {
        const session=generation;
        const files=await list();
        const items=[], manifest=[];
        let total=0;
        const limit=512*1024*1024;
        if(files.length>65534)throw new Error("Too many files for a single ZIP.");
        if(files.reduce((n,f)=>n+Number(f.size||0),0)>limit)
            throw new Error("This backup exceeds the browser's 512 MiB export limit.");
        for(const file of files) {
            if(session!==generation)throw new Error("Session changed.");
            const blob=await (await request("files/"+encodeURIComponent(file.id)+"?alt=media")).blob();
            total+=blob.size;
            if(total>limit)throw new Error("This backup exceeds the browser's 512 MiB export limit.");
            const safe=String(file.name).replace(/[^A-Za-z0-9._-]/g,"_").slice(0,180);
            const name="files/"+String(file.id).replace(/[^A-Za-z0-9_-]/g,"_")+"/"+(safe==="."||safe===".."||!safe?"data":safe);
            items.push({name,blob});
            manifest.push({id:file.id,name:file.name,archivePath:name,size:blob.size});
        }
        items.push({name:"manifest.json",blob:new Blob([JSON.stringify({format:"MyNotes Google Drive export",exportedUtc:new Date().toISOString(),files:manifest},null,2)],{type:"application/json"})});
        await zip(items,"MyNotes-Google-Drive-"+new Date().toISOString().slice(0,10)+".zip",session);
    }
    async function clearStorage(expectedAccount, expectedIds) {
        const session = generation;
        const user = await account();
        if (session !== generation || user.permissionId !== expectedAccount)
            throw new Error("Google account changed. Reconnect and try again.");
        const current = await list();
        const ids = new Set(expectedIds);
        if (current.length !== ids.size || current.some(f => !ids.has(f.id)))
            throw new Error("Cloud storage changed. Refresh and confirm again.");
        let deleted = 0;
        for (const file of current) {
            if (session !== generation) throw new Error("Session changed.");
            try {
                await request("files/" + encodeURIComponent(file.id), "DELETE");
                deleted++;
            } catch (error) {
                throw new Error("Deleted " + deleted + " of " + current.length + " files. " + error.message);
            }
        }
        if (session !== generation) throw new Error("Session changed.");
        const remaining = await list();
        return {deleted, remaining:remaining.length};
    }
    return {clearStorage,completeBackup,downloadDrawing,downloadAllDrawings,downloadArchive,connect,disconnect,account,list,read,attachment,download,exportText,clearMedia,renderReport,renderDrawing,print:()=>window.print()};
})();
