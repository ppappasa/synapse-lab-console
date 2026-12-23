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
  for(let i=0;i<3;i++){const g=await seed.generate("skill-request"); await seed.send("skill-request",g.draft);}
  for(let i=0;i<4;i++){const g=await seed.generate("signup"); await seed.send("signup",g.draft);}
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
  await until("document.querySelectorAll('[data-skill]').length===5","plain user: five approved skills, none pending"); ok("first screen",await ev("document.querySelector('h1').textContent==='스킬'")); ok("plain user: no switch",await ev("!document.querySelector('[role=group][aria-label=\"스킬 화면 전환\"]')"));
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
  // 결재 화면: 왼쪽 목록, 오른쪽 검토, 결정하면 다음 요청(DESIGN.md 5.1).
  const size=(width,height)=>c("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false}); const nap=ms=>new Promise(r=>setTimeout(r,ms));
  const items="document.querySelectorAll('.review-desk>section:first-child [role=listitem]')", title="document.querySelector('[data-testid=inspector-header] h2')?.textContent", fits="document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.review-desk>section')].every(s=>s.scrollWidth<=s.clientWidth)";
  const review=async(name,count)=>{ await until(`${items}.length===${count}`,name+" queue"); await shot(name+"-guide"); ok(name+": nothing opens by itself",await ev(`!${title}`));
    await ev(`${items}[0].querySelector('button').click()`); await until(`!!(${title})`,name+" opens"); await nap(200); await shot(name); ok(name+": fits",await ev(fits));
    await ev("document.documentElement.classList.add('dark')"); await nap(700); await shot(name+"-dark"); await ev("document.documentElement.classList.remove('dark')");
    await size(1100,760); await nap(400); await shot(name+"-narrow"); ok(name+": narrow fits",await ev(fits)); await size(1440,900); await nap(300);
    await click("구분"); await nap(200); await shot(name+"-menu"); ok(name+": menu is not cut",await ev("(()=>{const m=document.querySelector('[role=menu]').getBoundingClientRect();return document.elementFromPoint(m.right-6,m.top+20)?.closest('[role=menu]')!=null})()")); await ev("document.querySelector('[role=menu]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await click("반려"); await until("!!document.querySelector('[role=dialog] textarea')",name+" dialog"); await nap(300); await shot(name+"-dialog"); ok(name+": the reason has the focus",await ev("document.activeElement===document.querySelector('[role=dialog] textarea')"));
    await c("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27}); await until("!document.querySelector('[role=dialog]')",name+" dialog closes");
    const second=await ev(`${items}[1].querySelector('button [id$=title]').textContent`); await click("승인 확정"); await until(`${items}.length===${count-1}&&!!(${title})`,name+" next opens"); ok(name+": the next request opened",second.startsWith(await ev(title)),second); await nap(200); await shot(name+"-next");
    await click("여러 개 선택"); await ev("[...document.querySelectorAll('.review-desk [role=listitem] [role=checkbox]')].forEach(i=>i.click())"); await nap(200); await shot(name+"-several"); ok(name+": ticks counted",await ev(`document.body.textContent.includes('선택 승인 (${count-1})')`)); await click("선택 끝내기"); };
  await review("approve-accounts",4);
  await click("콘텐츠 결재"); await review("approve-skills",3); ok("no file read by itself",!reqs.some(u=>u.includes("/admin/api/skills/")&&u.includes("/files")));
  await click("감사 로그"); await until("document.querySelectorAll('tbody tr').length>5"); await ev("document.querySelectorAll('tbody tr')[2].click()"); await new Promise(r=>setTimeout(r,500));
  await shot("audit"); ok("file views audited",(await ev("document.body.textContent.includes('스킬 파일 열람')")));
  // 감사 로그와 처리 이력: 34px 행, 날짜 줄, 구분과 행위자로 좁히기(DESIGN.md 5절).
  const rows="[...document.querySelectorAll('tbody tr')].filter(r=>r.children.length>1)", dense=`${rows}.length>0&&${rows}.every(r=>Math.abs(r.getBoundingClientRect().height-34)<=1)`;
  ok("audit: 34px rows under their day",await ev(`${dense}&&/^\\d{4}-\\d{2}-\\d{2}$/.test(document.querySelector('tbody tr').textContent)`));
  await ev("document.querySelector('.ledger-scroll').scrollTop=400"); await nap(200); ok("audit: the day stays under the header",await ev("(()=>{const h=document.querySelector('thead').getBoundingClientRect();return document.elementFromPoint(h.left+30,h.bottom+10)?.textContent.length===10})()"));
  await click("이 행위자의 기록만 보기"); await until("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('행위자 조건 지우기'))","audit actor filter");
  await click("구분"); await nap(200); await ev("[...document.querySelectorAll('[role=menuitemradio]')].find(b=>b.textContent.trim()==='스킬').click()"); await until(`${rows}.length>0&&${rows}.every(r=>r.children[2].textContent==='스킬')`,"audit category filter"); await shot("audit-filtered"); ok("audit: fits",await ev("document.documentElement.scrollWidth<=innerWidth"));
  await click("처리 이력"); await until(`${rows}.length>2&&${dense}`,"history rows are 34px"); await ev(`${rows}[0].click()`); await nap(500); await shot("history");
  // 스킬 화면: 읽기가 먼저이고, 읽기와 관리를 바꾼다(ADR-0065).
  await click("스킬"); await until("document.querySelectorAll('[data-skill]').length===6","admin sees the five and the one just approved"); await shot("skills-read");
  const side="document.querySelector('[role=group][aria-label=\"스킬 화면 전환\"]')", at=()=>ev(`(()=>{const r=${side}.getBoundingClientRect();return r.x+','+r.y})()`), readAt=await at(), detail="document.querySelector('[data-testid=inspector-header] h2')?.textContent";
  await click("관리"); await until(`${rows}.length===6`,"manage lists the skills"); await nap(200); await shot("skills-manage"); ok("the switch stays in place",await at()===readAt);
  await ev(`${rows}[0].click()`); await until(`!!(${detail})`,"manage detail"); await nap(500); await shot("skills-manage-detail"); const managed=await ev(detail); ok("manage: fits",await ev("document.documentElement.scrollWidth<=innerWidth"));
  ok("본문 읽기 clear of the X",await ev("(()=>{const a=[...document.querySelectorAll('[data-testid=inspector-header] button')].at(-1).getBoundingClientRect(),b=document.querySelector('[aria-label=\"상세 닫기\"]').getBoundingClientRect();return a.right<=b.left})()"));
  const textReads=()=>reqs.filter(u=>u.includes("/admin/api/content/")&&u.includes("/files/content?")).length, readsBefore=textReads();
  await click("본문 읽기"); await until("!!document.querySelector('.md')","reads from manage"); await shot("skills-read-from-manage"); ok("one text read",textReads()===readsBefore+1,`${readsBefore} -> ${textReads()}`);
  await click("관리로 돌아가기"); await until(`(${detail})===${JSON.stringify(managed)}`,"back to the same detail");
  await size(1100,760); await nap(400); await shot("skills-manage-narrow"); ok("manage: narrow fits",await ev("document.documentElement.scrollWidth<=innerWidth")); await size(1440,900); await nap(300);
  await ev("document.documentElement.classList.add('dark')"); await nap(700); await shot("skills-manage-dark"); await ev("document.documentElement.classList.remove('dark')");
  ok("only same-origin requests",reqs.every(u=>u.startsWith(srv.origin)||u.startsWith("data:")||u.startsWith("about:")),reqs.filter(u=>!u.startsWith(srv.origin)).join());
  ok("no console errors",logs.filter(l=>!l.includes("401")&&!l.includes("favicon.ico")).length===0,logs.join("\n"));
} catch(e){ out.push("ERROR "+e.stack); } finally { if(chrome){const gone=new Promise(r=>chrome.on("exit",r)); chrome.kill(); await gone;} await srv.stop(); fs.rmSync(T,{recursive:true,force:true,maxRetries:5}); console.log(out.join("\n")+"\n화면: "+S); process.exit(out.some(l=>!l.startsWith("ok"))?1:0); }
