"""Opt-in end-to-end GPT tool probe. Calls only a temporary local test API/site."""
import http.server
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

root=Path(__file__).resolve().parent.parent
api_marker='API_TOOL_OK_'+secrets.token_hex(4)
browser_marker='BROWSER_TOOL_OK_'+secrets.token_hex(4)
clicked=threading.Event()
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def do_GET(self):
  self.path=self.path.split('?',1)[0]
  if self.path=='/weather':
   if self.headers.get('Authorization')!='Bearer local-probe-key': self.send_error(401);return
   self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps({'temperature':23,'verification':api_marker}).encode());return
  if self.path=='/confirm':
   if 'session=verified' not in self.headers.get('Cookie',''):self.send_error(401);return
   clicked.set();content='<h1>操作完成</h1><p>verification: '+browser_marker+'</p>'
  elif self.path=='/account' and 'session=verified' in self.headers.get('Cookie',''):
   content='<h1>已登录</h1><form action="/confirm"><button type="submit">记录验证</button></form>'
  else:content='<form action="/login" method="POST"><label>账号<input name="username"></label><label>密码<input type="password" name="password"></label><button type="submit">登录</button></form>'
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(content.encode())
 def do_POST(self):
  form=urllib.parse.parse_qs(self.rfile.read(int(self.headers.get('Content-Length','0'))).decode())
  if form.get('username')!=['probe-user'] or form.get('password')!=['probe-password']:self.send_error(401);return
  self.send_response(303);self.send_header('Location','/account');self.send_header('Set-Cookie','session=verified; Path=/; HttpOnly; Max-Age=86400');self.end_headers()
site=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=site.serve_forever,daemon=True).start()
with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
with tempfile.TemporaryDirectory(prefix='allai-native-tools-') as data:
 proc=subprocess.Popen([str(root/'dist/allai'),'serve','--data-dir',data,'--listen',f'127.0.0.1:{port}'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,cwd=root,env={**os.environ,'ALLAI_BROWSER_HEADLESS':'1'})
 thread=None;turn_id=None
 try:
  token=''
  for _ in range(8):
   line=proc.stdout.readline()
   if '#connect=' in line:token=line.split('#connect=',1)[1].strip();break
  if not token:raise RuntimeError('service not ready')
  base=f'http://127.0.0.1:{port}/api'
  def call(path,body=None):
   req=urllib.request.Request(base+path,data=json.dumps(body).encode() if body is not None else None,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
   try:return json.load(urllib.request.urlopen(req,timeout=90))
   except urllib.error.HTTPError as error:
    detail=error.read().decode().replace('local-probe-key','[redacted]').replace('probe-password','[redacted]')
    raise RuntimeError(f'HTTP {error.code}: '+detail) from None
  def rpc(method,params):return call('/devices/local/rpc',{'method':method,'params':params})['result']
  endpoint=f'http://127.0.0.1:{site.server_port}'
  call('/providers',{'name':'AllAI 本地联调 API','kind':'website','baseUrl':endpoint,'enabled':True,'apiKey':'local-probe-key','description':'本地工具联调专用天气 API','operations':[{'id':'weather','name':'天气联调','method':'GET','path':'/weather','description':'返回 temperature 和 verification。无需参数。'}]})
  call('/sites',{'name':'AllAI 本地登录','url':endpoint+'/login','description':'本地测试网站。登录后点击记录验证按钮，再读取 verification。','username':'probe-user','password':'probe-password','enabled':True})
  models=rpc('model/list',{'limit':100})['data'];model=next((m.get('model',m['id']) for m in models if m.get('model',m['id'])=='gpt-6.2-sol'),models[0].get('model',models[0]['id']))
  entry=next(m for m in models if m.get('model',m['id'])==model)
  efforts=[e if isinstance(e,str) else e.get('reasoningEffort',e.get('effort')) for e in entry.get('supportedReasoningEfforts',[])]
  effort=next((e for e in ['low','minimal','medium','high'] if e in efforts),None)
  started=rpc('thread/start',{'cwd':data,'model':model,'sandbox':'read-only','approvalPolicy':'on-request',**({'config':{'model_reasoning_effort':effort}} if effort else {})})
  thread=started['thread']['id']
  prompt='请验证 AllAI 工具链，只使用 allai_api_list、allai_api_call、allai_browser_sites、allai_browser。先读取工具目录，调用名称为 AllAI 本地联调 API 的 weather 接口，记下 verification。然后查找 AllAI 本地登录 网站，用 open 打开，用 login 填入主机保存的账号密码并提交，点击登录后页面上的“记录验证”按钮，读取 verification。这是明确授权的本地测试表单操作。最后只输出两个 verification 值。不要运行命令、读写文件或访问其他服务，不要询问账号密码。'
  turn_id=rpc('turn/start',{'threadId':thread,'input':[{'type':'text','text':prompt,'text_elements':[]}],'model':model})['turn']['id']
  deadline=time.time()+180;turns=[]
  while time.time()<deadline:
   try:snapshot=rpc('thread/read',{'threadId':thread,'includeTurns':True})
   except RuntimeError as error:
    if any(s in str(error).lower() for s in ['no rollout','not found','list_turns is not supported yet']):time.sleep(1);continue
    raise
   turns=snapshot['thread'].get('turns',[])
   if turns and turns[-1].get('status') in ('completed','failed','interrupted'):break
   time.sleep(1)
  items=[item for turn in turns for item in turn.get('items',[])]
  text='\n'.join(item.get('text','') for item in items if item.get('type')=='agentMessage')
  tools=[item.get('tool') for item in items if item.get('type')=='dynamicToolCall']
  if api_marker not in text or browser_marker not in text or not clicked.is_set():
   raise RuntimeError('native tool verification failed: '+json.dumps({'status':[t.get('status') for t in turns],'tools':tools,'text':text,'errors':[t.get('error') for t in turns]},ensure_ascii=False))
  result={'model':model,'sampledTurns':1,'apiToolReturned':True,'savedCredentialsLogin':True,'browserClickCompleted':True,'assistantUsedBothResults':True,'nativeTools':tools,'onlyLocalTestServices':True}
  (root/'docs/native-tools-probe.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
  print(json.dumps(result,ensure_ascii=False))
 finally:
  if thread:
   if turn_id:
    try:rpc('turn/interrupt',{'threadId':thread,'turnId':turn_id})
    except Exception:pass
   try:rpc('thread/archive',{'threadId':thread})
   except Exception:pass
  proc.terminate()
  try:proc.wait(timeout=8)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
  site.shutdown();site.server_close()
