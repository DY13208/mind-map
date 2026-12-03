if (!process.env.LIBRECHAT_E2E_TRANSPORT_BASE) process.chdir(require('path').resolve(__dirname, '../../..'))
const fs = require('fs')
const assert = require('assert/strict')
const settings = process.env.DOMAIN_CLIENT ? process.env : require('../manage.cjs').readEnv('.secrets/librechat.env')
const origin = new URL(settings.DOMAIN_CLIENT).origin
const fixtures = JSON.parse(fs.readFileSync(process.env.LIBRECHAT_E2E_FIXTURES || '.tmp/librechat-sso-fixtures.json'))
const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
class Jar {
  constructor() { this.cookies=[] }
  set(name,value,path='/') { this.cookies=this.cookies.filter(c=>c.name!==name||c.path!==path);this.cookies.push({name,value,path}) }
  header(url) { return this.cookies.filter(c=>new URL(url).pathname.startsWith(c.path)).sort((a,b)=>b.path.length-a.path.length).map(c=>c.name+'='+c.value).join('; ') }
  update(response) {
    for(const line of response.headers.getSetCookie()) {
      const [pair,...attributes]=line.split(';');const i=pair.indexOf('=');
      const path=attributes.find(a=>/^\s*path=/i.test(a))?.trim().slice(5)||'/';
      this.set(pair.slice(0,i),pair.slice(i+1),path)
    }
  }
  clone() { const jar=new Jar();jar.cookies=JSON.parse(JSON.stringify(this.cookies));return jar }
}
async function request(jar,path,{method='GET',body,token,form}={}) {
  const url=new URL(path,origin).href
  const transport=process.env.LIBRECHAT_E2E_TRANSPORT_BASE
  const transportUrl=transport?new URL(new URL(url).pathname+new URL(url).search,transport).href:url
  const options={method,headers:{'User-Agent':ua,Cookie:jar.header(url),Origin:origin,
    ...(transport?{Host:new URL(origin).host,'X-Forwarded-Host':new URL(origin).host,'X-Forwarded-Proto':new URL(origin).protocol.slice(0,-1)}:{}),
    ...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...(form?{'Content-Type':'application/x-www-form-urlencoded'}:{})},
    body:form?form.toString():body?JSON.stringify(body):undefined,redirect:'manual',signal:AbortSignal.timeout(30000)}
  const response=transport?await new Promise((resolve,reject)=>{
    const request=require('http').request(transportUrl,{method:options.method,headers:options.headers,signal:options.signal},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>{
        const headers=new Headers()
        for(const [name,value] of Object.entries(res.headers))for(const item of Array.isArray(value)?value:[value])if(item!==undefined)headers.append(name,item)
        const text=Buffer.concat(chunks).toString('utf8')
        resolve({status:res.statusCode,ok:res.statusCode>=200&&res.statusCode<300,headers,text:async()=>text,json:async()=>JSON.parse(text)})
      })
    });request.on('error',reject);request.end(options.body)
  }):await fetch(transportUrl,options)
  jar.update(response);return response
}
async function login(jar) {
  let path='/ai-workspace/oauth/openid'
  let options={}
  for(let n=0;n<20;n++){
    const r=await request(jar,path,options);options={}
    console.log('SSO step:',new URL(path,origin).pathname,r.status)
    if(r.status>=300&&r.status<400){
      const next=new URL(r.headers.get('location'),new URL(path,origin))
      if(next.pathname.endsWith('/login'))console.log('Login error:',next.searchParams.get('error'))
      assert.equal(next.origin,origin,'SSO redirect must stay on the application origin')
      if(['/ai-workspace/c/new','/ai-workspace/','/ai-workspace'].includes(next.pathname))break
      path=next.href
    }else{
      const html=await r.text()
      const action=/<form method="post" action="([^"]+)"/.exec(html)?.[1]
      if(r.status===200&&action&&html.includes('document.forms[0].submit()')){
        const url=new URL(action,origin);assert.equal(url.origin,origin)
        const form=new URLSearchParams()
        for(const m of html.matchAll(/<input[^>]+name="([^"]+)"[^>]+value="([^"]*)"/g))form.set(m[1],m[2])
        path=url.href;options={method:'POST',form};continue
      }
      throw new Error('SSO failed: '+html.replace(/<style>[\s\S]*?<\/style>/g,'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(-900))
    }
  }
  const refresh=await request(jar,'/ai-workspace/api/auth/refresh',{method:'POST'})
  if(!refresh.ok)throw new Error('Refresh failed: '+refresh.status+' '+(await refresh.text()).slice(0,500))
  const data=await refresh.json();assert.ok(data.token,'SSO should create native authenticated session')
  return data
}
async function main(){
  const anon=new Jar()
  const config=await(await request(anon,'/ai-workspace/api/config')).text()
  assert.equal((await request(anon,'/ai-workspace/api/user')).status,401)
  const discovery=await(await request(anon,'/ai-identity/.well-known/openid-configuration')).json()
  assert.equal(discovery.issuer,origin+'/ai-identity')
  console.log('Discovery + unauthenticated denial: PASS')
  const a=new Jar();a.set('mind_map_session',encodeURIComponent(fixtures[0].token))
  const authA=await login(a)
  assert.equal(authA.user.provider,'openid')
  assert.equal(authA.user.name,fixtures[0].name)
  const b=a.clone();b.set('mind_map_session',encodeURIComponent(fixtures[1].token))
  assert.equal((await request(b,'/ai-workspace/api/user',{token:authA.token})).status,401)
  assert.equal((await request(b,'/ai-workspace/api/auth/refresh',{method:'POST'})).status,401)
  console.log('Old bearer / refresh denied after main account switch: PASS')
  const authB=await login(b)
  assert.equal(authB.user.name,fixtures[1].name)
  assert.notEqual(authA.user.id || authA.user._id,authB.user.id || authB.user._id)
  assert.notEqual(authA.user.openidId,authB.user.openidId)
  console.log('Two main users automatically mapped to distinct native users: PASS')
  const good=await request(a,'/ai-workspace/api/user',{token:authA.token});assert.equal(good.status,200)
  await request(b,'/api/auth/logout',{method:'POST',body:{}})
  assert.equal((await request(b,'/ai-workspace/api/user',{token:authB.token})).status,401)
  console.log('Main logout revokes AI gateway access: PASS')
  // A cloned cookie jar shares the server-side Express session. Switching B
  // replaces its OpenID capability; re-login A before exporting an MCP session.
  const restoredA = await login(a)
  fs.writeFileSync(process.env.LIBRECHAT_E2E_SESSION || '.tmp/librechat-sso-e2e-session.json',JSON.stringify({token:restoredA.token,cookie:a.header(origin+'/ai-workspace/api/user'),user:restoredA.user}))
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
