"""Actual Chromium, actual node core/server.mjs, and three explicit synthetic web pages.

No real model, account, browser profile, or third-party service is used. Requires
Python Playwright as an optional development test (not a runtime dependency).
"""
from __future__ import annotations
import contextlib
import json
import os
import pathlib
import queue
import re
import secrets
import subprocess
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parents[1]
API_KEY = secrets.token_hex(32)
PAGE_KEY = secrets.token_hex(32)
BRIDGE = ""
OUT = os.environ.get("WEB_BRIDGE_EVIDENCE_DIR")

def http(route, body=None, session=None, key=API_KEY):
    headers={"Authorization":"Bearer "+key}
    if body is not None: headers["Content-Type"]="application/json"
    if session: headers["X-Web-Bridge-Session"]=session
    req=urllib.request.Request(BRIDGE+route, data=None if body is None else json.dumps(body).encode(), headers=headers)
    return urllib.request.urlopen(req, timeout=10)

def get(route):
    with http(route) as r:return json.load(r)

def chat(model, text, session, **extra):
    body={"model":model,"messages":[{"role":"user","content":text}],**extra}
    with http("/v1/chat/completions",body,session) as r:return json.load(r)

def wait_for(fn, timeout=8):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        if fn():return
        time.sleep(.05)
    raise AssertionError("Wait timed out")

def read_sse(body, session):
    events=[]; chunks=[]; first=None; t0=time.monotonic()
    with http("/v1/chat/completions",body,session) as r:
        assert r.headers["Content-Type"].startswith("text/event-stream"),r.headers
        while True:
            line=r.readline().decode().strip()
            if not line:
                if not r.peek(1):break
                continue
            if not line.startswith("data: "):continue
            data=line[6:]
            if data=="[DONE]":
                return "".join(chunks),events,first,time.monotonic()-t0
            e=json.loads(data);events.append(e)
            if e.get("error"):raise AssertionError(e)
            delta=e["choices"][0]["delta"]
            if delta.get("content"):
                first=time.monotonic()-t0 if first is None else first
                chunks.append(delta["content"])
    raise AssertionError("SSE did not finish")

def status(page, label):
    expect(page.locator("#connection")).to_have_text(label, timeout=8000)

# A third independent origin proves the opt-in module works beyond /demo routes.
class ExternalPage(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        if self.path=="/":
            body=b"""<!doctype html><title>Self-owned external-origin fixture</title>
            <h1>Independent origin C</h1><label>Page key<input type=password id=key></label><button id=connect>Connect</button>
            <output id=state>idle</output><pre id=conversation></pre><script type=module src=/page.mjs></script>"""
            typ="text/html; charset=utf-8"
        elif self.path=="/page.mjs":
            body=(f'''import {{connectPageBridge}} from {json.dumps(BRIDGE+"/page/adapter.mjs")};
            const $=id=>document.getElementById(id);
            $("connect").onclick=async()=>{{
              const key=$("key").value;$("key").value="";
              try{{await connectPageBridge({{bridgeOrigin:{json.dumps(BRIDGE)},pageKey:key,adapterId:"external-origin-c",displayName:"External C",models:[{{id:"demo-c-cross-origin",stream:true,tools:false,options:[]}}],onStatus:s=>$("state").textContent=s,handle:async({{request,sessionId,emitText}})=>{{const result="C independent origin: "+request.messages.at(-1).content;$("conversation").textContent=sessionId+"\\n"+result;await emitText(result);return {{finishReason:"stop"}};}}}});}}catch(e){{$("state").textContent="error";}}
            }};''').encode()
            typ="text/javascript; charset=utf-8"
        else:self.send_error(404);return
        self.send_response(200);self.send_header("Content-Type",typ);self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)

def main():
    global BRIDGE
    external=ThreadingHTTPServer(("127.0.0.1",0),ExternalPage);thr=threading.Thread(target=external.serve_forever,daemon=True);thr.start()
    ext_origin=f"http://127.0.0.1:{external.server_port}"
    env={**os.environ,"WEB_BRIDGE_MODE":"webpage","WEB_BRIDGE_PORT":"0","WEB_BRIDGE_API_KEY":API_KEY,"WEB_BRIDGE_PAGE_KEY":PAGE_KEY,
         "WEB_BRIDGE_ENABLE_PAGE_DEMO":"1","WEB_BRIDGE_PAGE_ORIGINS":ext_origin,"WEB_BRIDGE_MAX_CONCURRENT":"2",
         "WEB_BRIDGE_TIMEOUT_MS":"5000","WEB_BRIDGE_PAGE_HEARTBEAT_MS":"8000"}
    proc=subprocess.Popen(["node","core/server.mjs"],cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        q=queue.Queue()
        threading.Thread(target=lambda:q.put(proc.stdout.readline()),daemon=True).start()
        line=q.get(timeout=10);m=re.search(r"Web Bridge listening on (http://127\.0\.0\.1:\d+)",line)
        assert m,"CLI failed to start"
        BRIDGE=m.group(1)
        assert get("/health")["transport"]=="authorized_webpage"
        assert get("/v1/models")["data"]==[]
        with sync_playwright() as pw:
            launch={"headless":True}
            if os.environ.get("WEB_BRIDGE_CHROMIUM_PATH"):launch["executable_path"]=os.environ["WEB_BRIDGE_CHROMIUM_PATH"]
            browser=pw.chromium.launch(**launch)
            context=browser.new_context(viewport={"width":1440,"height":1050})
            a=context.new_page();b=context.new_page();c=context.new_page()
            errors=[]
            for page in (a,b,c):page.on("pageerror",lambda e:errors.append(str(e)))
            for page,path in [(a,"/demo/a"),(b,"/demo/b")]:
                page.goto(BRIDGE+path);page.locator("#page-key").fill(PAGE_KEY);page.locator("#connect").click();status(page,"已连接")
                assert page.locator("#page-key").input_value()==""
            c.goto(ext_origin+"/");c.locator("#key").fill(PAGE_KEY);c.locator("#connect").click();expect(c.locator("#state")).to_have_text("connected",timeout=8000)
            models={x["id"] for x in get("/v1/models")["data"]}
            assert models=={"demo-a-text","demo-b-text","demo-b-tools","demo-c-cross-origin"},models
            print("PASS: 3 real webpages (2 origins), 4 declared model IDs",flush=True)
            # Two independent pages process actual local API requests concurrently.
            with ThreadPoolExecutor(max_workers=2) as pool:
                ra=pool.submit(chat,"demo-a-text","alpha 网页", "session-A")
                rb=pool.submit(chat,"demo-b-text","beta 网页", "session-B")
                assert ra.result()["choices"][0]["message"]["content"]=="A 网页实际处理：alpha 网页"
                assert rb.result()["choices"][0]["message"]["content"]=="B 网页实际处理：beta 网页"
            expect(a.locator("#conversation")).to_contain_text("A 网页实际处理：alpha 网页")
            expect(a.locator("#session")).to_contain_text("session-A")
            expect(b.locator("#jobs")).to_contain_text("session-B")
            expect(b.locator("#events")).to_contain_text("B 网页实际处理：beta 网页")
            assert "beta 网页" not in a.locator("#conversation").inner_text()
            assert "alpha 网页" not in b.locator("#jobs").inner_text()
            out=chat("demo-c-cross-origin","authorized local origin","session-C")
            assert out["choices"][0]["message"]["content"]=="C independent origin: authorized local origin"
            expect(c.locator("#conversation")).to_contain_text("session-C")
            print("PASS: API routed to actual webpages; session and model separation; external allowed origin",flush=True)
            text,events,first,total=read_sse({"model":"demo-a-text","messages":[{"role":"user","content":"真实逐段流式返回，不是最终文本重放！\n第二行。"}],"stream":True},"session-stream")
            assert text=="A 网页实际处理：真实逐段流式返回，不是最终文本重放！\n第二行。"
            assert first is not None and sum("content" in e["choices"][0]["delta"] for e in events)>=4 and total-first>.1
            expect(a.locator("#conversation")).to_contain_text("第二行。")
            print(f"PASS: true SSE from browser, first content {first:.3f}s, total {total:.3f}s",flush=True)
            tools=[{"type":"function","function":{"name":"local_echo","parameters":{"type":"object","properties":{"text":{"type":"string"}}}}}]
            tool_response=chat("demo-b-tools","tool payload","session-tools",tools=tools)
            choice=tool_response["choices"][0];assert choice["finish_reason"]=="tool_calls"
            call=choice["message"]["tool_calls"][0];assert call["function"]["name"]=="local_echo"
            assert json.loads(call["function"]["arguments"])=={"text":"tool payload"}
            expect(b.locator("#events")).to_contain_text("local_echo")
            follow={"model":"demo-b-tools","messages":[{"role":"user","content":"tool payload"},choice["message"],{"role":"tool","tool_call_id":call["id"],"content":"synthetic result only"}]}
            with http("/v1/chat/completions",follow,"session-tools") as r:answer=json.load(r)
            assert answer["choices"][0]["message"]["content"]=="B 网页收到工具结果：synthetic result only"
            expect(b.locator("#events")).to_contain_text("synthetic result only")
            _,ts,_,_=read_sse({"model":"demo-b-tools","messages":[{"role":"user","content":"stream tool"}],"tools":tools,"stream":True},"session-tools-stream")
            assert any(e["choices"][0]["delta"].get("tool_calls") for e in ts) and ts[-1]["choices"][0]["finish_reason"]=="tool_calls"
            print("PASS: native webpage function event, nonstream and streaming, downstream result round trip",flush=True)
            if OUT:
                dest=pathlib.Path(OUT);dest.mkdir(parents=True,exist_ok=True)
                status(a,"已连接");status(b,"已连接")
                a.screenshot(path=str(dest/"webpage_model_a_real.png"),full_page=True)
                b.screenshot(path=str(dest/"webpage_model_b_real.png"),full_page=True)
                dashboard=context.new_page();dashboard.goto(BRIDGE+"/");dashboard.screenshot(path=str(dest/"webpage_bridge_status_real.png"),full_page=True)
                c.screenshot(path=str(dest/"webpage_external_origin_real.png"),full_page=True)
                dashboard.close()
            for mdl,kwargs,expected in [("demo-a-text",{"tools":tools},400),("absent-model",{},404),("demo-a-text",{},429)]:
                try:
                    chat(mdl,"DEMO_RATE_LIMIT" if expected==429 else "bad request","negative",**kwargs)
                    raise AssertionError("Expected HTTP error")
                except urllib.error.HTTPError as e:
                    assert e.code==expected,(e.code,expected)
                    if expected==429:assert e.headers["Retry-After"]=="30"
            print("PASS: unadvertised model/tools rejected; rate limit propagated, not bypassed",flush=True)
            old=get("/health")["cancelledJobs"]
            r=http("/v1/chat/completions",{"model":"demo-a-text","messages":[{"role":"user","content":"DEMO_SLOW"}],"stream":True},"session-cancel")
            try:
                for _ in range(10):
                    line=r.readline()
                    if b'"content"' in line:break
                assert b'"content"' in line
            finally:r.close()
            wait_for(lambda:get("/health")["cancelledJobs"]>old)
            status(a,"已连接")
            after=chat("demo-a-text","after cancellation","session-after")
            assert after["choices"][0]["message"]["content"]=="A 网页实际处理：after cancellation"
            print("PASS: client cancellation aborts actual page task; later request remains clean",flush=True)
            # Actual page disconnect removes models and never silently reroutes.
            b.locator("#disconnect").click();status(b,"未连接")
            wait_for(lambda:"demo-b-tools" not in {x["id"] for x in get("/v1/models")["data"]})
            assert get("/health")["connectedAdapters"]==2
            assert not errors,errors
            if OUT:
                dest=pathlib.Path(OUT);dest.mkdir(parents=True,exist_ok=True)
                dashboard=context.new_page();dashboard.goto(BRIDGE+"/");dashboard.screenshot(path=str(dest/"webpage_bridge_regression_real.png"),full_page=True)
            print("PASS: explicit webpage disconnect removes advertised models; no browser JS errors",flush=True)
            context.close();browser.close()
    finally:
        proc.terminate()
        try:proc.wait(timeout=5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=3)
        external.shutdown();external.server_close()

if __name__=="__main__":main()
