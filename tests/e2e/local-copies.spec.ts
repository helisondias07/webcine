import {test,expect,type Page} from "@playwright/test";
import {readFileSync} from "node:fs";
const clip=readFileSync("video/public/clips/clip_room_active.webm");
const name="comparacao-privada.webm";
async function choose(p:Page,body:Buffer) {
 const [c]=await Promise.all([p.waitForEvent("filechooser"),p.getByTestId("empty-local-file-button").click()]);
 await c.setFiles({name,mimeType:"video/webm",buffer:body});
}
const state=(p:Page)=>p.locator("#leftVideo").evaluate((v:HTMLVideoElement)=>({
  time:v.currentTime,paused:v.paused,muted:v.muted,vol:v.volume,local:v.src.startsWith("blob:"),seconds:v.duration
}));
async function checkGap(a:Page,b:Page,command:string,paused:boolean){
 await a.waitForTimeout(10000);
 const [x,y]=await Promise.all([state(a),state(b)]);
 const drift=Math.abs(x.time-y.time);
 console.log("sync",JSON.stringify({command,x,y,drift}));
 expect(x.paused).toBe(paused);expect(y.paused).toBe(paused);
 expect(drift).toBeLessThanOrEqual(0.5);
 expect(y.muted).toBe(true);
 expect(y.vol).toBeCloseTo(0.36,2);
}
test("cópias locais: versões, privacidade, pausa, avanço, retomada e reconexão",async({browser})=>{
 test.setTimeout(150000);
 const a=await browser.newPage(),b=await browser.newPage({viewport:{width:810,height:1080},hasTouch:true});
 const network={oversize:0,leak:0,copy:0};
 try{
 for(const p of [a,b]){
   await p.addInitScript(()=>localStorage.setItem("watchparty-showchatcolumn","0"));
   p.on("websocket",socket=>socket.on("framesent",({payload})=>{
     if(payload.length>16384)network.oversize++;
     if(payload.includes(name))network.leak++;
     if(typeof payload==="string"&&payload.includes("CMD:localCopy")&&/[a-f0-9]{64}/.test(payload))network.copy++;
   }));
   p.on("request",r=>{const body=r.postDataBuffer();if(body&&body.length>16384)network.oversize++;
     if(r.url().includes(name)||body?.includes(name))network.leak++});
 }
 await a.goto("/");
 await a.getByRole("button",{name:"Nova sala"}).first().click();
 await expect(a).toHaveURL(/\/watch\/[a-z0-9-]+/);
 await choose(a,clip);await expect.poll(async()=>(await state(a)).seconds).toBeGreaterThan(20);
 await a.getByRole("button",{name:"Reproduzir",exact:true}).click();
 await expect.poll(async()=>(await state(a)).time).toBeGreaterThan(1);
 await b.goto(a.url());
 const other=Buffer.from(clip);other[Math.floor(other.length/2)]^=1;
 await choose(b,other);
 await expect(b.getByText(/Os arquivos são diferentes/)).toBeVisible();
 expect((await state(b)).local).toBe(false);
 await choose(b,clip);
 await expect.poll(async()=>(await state(b)).paused).toBe(false);
 await expect.poll(async()=>Math.abs((await state(a)).time-(await state(b)).time)).toBeLessThanOrEqual(.5);
 await a.keyboard.press("Space");await expect.poll(async()=>(await state(b)).paused).toBe(true);
 await b.locator("#leftVideo").evaluate((v:HTMLVideoElement)=>{v.volume=.36});
 await b.locator("#watchPlayerShell").hover();
 if((await state(b)).muted)await b.getByRole("button",{name:"Desmutar",exact:true}).click();
 await b.getByRole("button",{name:"Mutar",exact:true}).click();
 await checkGap(a,b,"pausa",true);
 const before=(await state(a)).time;
 await a.getByRole("button",{name:"Avançar 10 segundos"}).click();
 await expect.poll(async()=>(await state(b)).time).toBeGreaterThan(before+9);
 await checkGap(a,b,"avanco",true);
 await a.getByRole("button",{name:"Voltar 10 segundos"}).click();
 await expect.poll(async()=>(await state(b)).time).toBeLessThan(before+.5);
 await b.evaluate(()=>window.watchparty.socket?.disconnect());
 await b.evaluate(()=>window.watchparty.socket?.connect());
 await expect.poll(()=>b.evaluate(()=>window.watchparty.socket?.connected)).toBe(true);
 await checkGap(a,b,"reconexao",true);
 await a.getByRole("button",{name:"Reproduzir",exact:true}).click();
 await checkGap(a,b,"retomada",false);
 console.log("transport",network);
 expect(network.copy).toBeGreaterThanOrEqual(4);
 expect(network.leak).toBe(0);expect(network.oversize).toBe(0);
 }finally{await Promise.all([a.close(),b.close()])}
});
