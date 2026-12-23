// 실제 서버와 headless Chrome으로 콘솔 화면을 확인하고 화면을 PNG로 남긴다(시험 도구, 의존성 없음).
//   node tools/console-check/check.mjs [PNG를 둘 폴더]
// 서버는 임시 폴더와 18197 포트를 쓰므로 켜 둔 시험판(18095)과 겹치지 않고, 끝나면 데이터를 지운다.
// 먼저 콘솔을 빌드하고 SYNAPSE_LAB_REQUIRE_CONSOLE=1 로 서버를 빌드해 둔다.
// Chrome 위치는 CHROME_BIN으로 바꾼다. 실패가 있으면 종료 코드 1.
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const R=path.resolve(import.meta.dirname,"../.."), T=fs.mkdtempSync(path.join(os.tmpdir(),"console-check-")), S=path.resolve(process.argv[2]??fs.mkdtempSync(path.join(os.tmpdir(),"console-shots-")));
const CHROME=process.env.CHROME_BIN??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
fs.mkdirSync(S,{recursive:true});
const { startTempAdmin } = await import(R+"/tools/linked-client-sim/src/admin-server.mjs");
const { AdminApi } = await import(R+"/tools/linked-client-sim/src/admin-api.mjs");
const { DummySeeder, DUMMY_PASSWORD } = await import(R+"/tools/linked-client-sim/src/dummy.mjs");
const srv = await startTempAdmin({ bin:R+"/target/debug/synapse-lab-console", port:18197, dir:T+"/data" });
let chrome; const out=[]; const ok=(n,c,x="")=>out.push(`${c?"ok":"FAIL"} ${n} ${x}`);
try {
  const adminApi=new AdminApi(srv.origin,srv.adminLoginId,srv.adminPassword); const seed=new DummySeeder({origin:srv.origin,adminApi});
  const users=[]; for(let i=0;i<2;i++){const g=await seed.generate("user"); await seed.send("user",g.draft); users.push(g.draft.loginId);}
  for(let i=0;i<5;i++){const g=await seed.generate("skill");
    if(i===4){ g.draft.script="#!/bin/sh\necho ok\n"; g.draft.skillMd="---\nname: "+g.draft.skillName+"\ndescription: x\n---\n# 코드 리뷰 도우미\n\n변경 내용을 읽고 **위험한 부분**을 먼저 알려 줍니다. [안내](https://example.com) [위험](javascript:alert(1))\n\n## 쓰는 법\n\n1. 변경을 준비합니다.\n2. `review` 를 실행합니다.\n\n- [x] 테스트\n- [ ] 문서\n\n### 예시\n\n```sh\nreview --base develop\n```\n\n## 판단 기준\n\n| 등급 | 뜻 |\n|---|---|\n| 높음 | 바로 고칩니다 |\n| 낮음 | 나중에 고쳐도 됩니다 |\n\n> 확실하지 않으면 묻습니다.\n\n<img src=x onerror=\"window.pwned=1\">\n\n![구조도](https://example.com/a.png)\n"; }
    await seed.send("skill",g.draft); if(i===4) users.skill=g.draft.bundleName;}
  for(let i=0;i<2;i++){const g=await seed.generate("skill-request"); await seed.send("skill-request",g.draft);}
  for(let i=0;i<2;i++){const g=await seed.generate("signup"); await seed.send("signup",g.draft);}
  chrome=spawn(CHROME,["--headless=new","--remote-debugging-port=9377","--user-data-dir="+T+"/chrome","--no-first-run","--window-size=1440,900","about:blank"],{stdio:"ignore"});
  let t; for(let i=0;i<60&&!t;i++){await new Promise(r=>setTimeout(r,150)); t=await fetch("http://127.0.0.1:9377/json").then(r=>r.json()).then(l=>l.find(x=>x.type==="page")).catch(()=>null);}
  const ws=new WebSocket(t.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
  let id=0; const wait=new Map(), logs=[], reqs=[]; ws.onmessage=m=>{const d=JSON.parse(m.data); if(d.id){wait.get(d.id)?.(d.result??d.error);} else if(d.method==="Runtime.exceptionThrown"||(d.method==="Log.entryAdded"&&d.params.entry.level==="error")) logs.push(JSON.stringify(d.params).slice(0,250)); else if(d.method==="Network.requestWillBeSent") reqs.push(d.params.request.url);};
  const c=(method,params={})=>new Promise(r=>{wait.set(++id,r);ws.send(JSON.stringify({id,method,params}));});
  for(const d of ["Page","Runtime","Log","Network"]) await c(d+".enable");
  await c("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  const ev=async e=>(await c("Runtime.evaluate",{expression:e,awaitPromise:true,returnByValue:true})).result?.value;
  const until=async(e,n)=>{for(let i=0;i<80;i++){if(await ev(e))return true; await new Promise(r=>setTimeout(r,100));} ok(n??e,false,"시간 초과"); return false;};
  const shot=async n=>fs.writeFileSync(path.join(S,n+".png"),Buffer.from((await c("Page.captureScreenshot",{format:"png"})).data,"base64"));
  const click=t=>ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>(b.getAttribute('title')||b.textContent).trim().startsWith(${JSON.stringify(t)}));b?.click();return !!b})()`);
  const type=async(sel,v)=>{await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.focus();e.click();e.select&&e.select()})()`); await c("Input.insertText",{text:v});};
  const login=async(u,p)=>{await c("Page.navigate",{url:srv.origin+"/console/"}); await until("document.querySelectorAll('input').length>=2"); await type("input:not([type=password]):not([type=checkbox])",u); await type("input[type=password]",p); await click("로그인"); };
  await login(users[0],DUMMY_PASSWORD);
  await until("document.querySelectorAll('[data-skill]').length===5","plain user: five approved skills, none pending"); ok("first screen",await ev("document.querySelector('h1').textContent==='둘러보기'"));
  await shot("store");
  await ev(`[...document.querySelectorAll('[data-skill]')].find(b=>b.textContent.includes(${JSON.stringify(users.skill)})).click()`);
  await until("!!document.querySelector('.md h2')","reader draws text"); await new Promise(r=>setTimeout(r,200)); await shot("reader");
  ok("no script ran, no image element",await ev("!window.pwned&&!document.querySelector('.md img')&&document.querySelectorAll('.md a').length===1"));
  ok("no horizontal overflow",await ev("document.documentElement.scrollWidth<=innerWidth"));
  await click("파일"); await ev("document.querySelectorAll('[role=tabpanel] li button')[1].click()"); await until("!!document.querySelector('pre[aria-label]')","file opens"); await shot("files");
  await click("버전 이력"); await shot("versions");
  await ev("history.back()"); await until("document.querySelectorAll('[data-skill]').length===5&&!document.querySelector('[role=tabpanel]')","back to store");
  await ev("document.documentElement.classList.add('dark')"); await new Promise(r=>setTimeout(r,700)); await shot("store-dark"); await ev("document.documentElement.classList.remove('dark')");
  await c("Emulation.setDeviceMetricsOverride",{width:1100,height:760,deviceScaleFactor:1,mobile:false}); await new Promise(r=>setTimeout(r,300)); await shot("store-narrow"); ok("narrow: no overflow",await ev("document.documentElement.scrollWidth<=innerWidth"));
  await c("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await c("Network.clearBrowserCookies"); await login(srv.adminLoginId,srv.adminPassword);
  await until("document.querySelectorAll('tbody tr').length>=2","admin queue"); await ev("document.querySelector('tbody tr').click()"); await new Promise(r=>setTimeout(r,600)); await shot("admin-pending");
  await click("감사 로그"); await until("document.querySelectorAll('tbody tr').length>5"); await ev("document.querySelectorAll('tbody tr')[2].click()"); await new Promise(r=>setTimeout(r,500));
  await shot("audit"); ok("file views audited",(await ev("document.body.textContent.includes('skill.file_view')")));
  await click("둘러보기"); await until("document.querySelectorAll('[data-skill]').length===5","admin sees the same five");
  ok("only same-origin requests",reqs.every(u=>u.startsWith(srv.origin)||u.startsWith("data:")||u.startsWith("about:")),reqs.filter(u=>!u.startsWith(srv.origin)).join());
  ok("no console errors",logs.filter(l=>!l.includes("401")&&!l.includes("favicon.ico")).length===0,logs.join("\n"));
} catch(e){ out.push("ERROR "+e.stack); } finally { if(chrome){const gone=new Promise(r=>chrome.on("exit",r)); chrome.kill(); await gone;} await srv.stop(); fs.rmSync(T,{recursive:true,force:true,maxRetries:5}); console.log(out.join("\n")+"\n화면: "+S); process.exit(out.some(l=>!l.startsWith("ok"))?1:0); }
