export const entryStyle = `
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:20px;background:#eef2f8;color:#171c35;font:16px system-ui}
form{width:min(100%,390px);border:1px solid #dfe4ed;border-radius:24px;padding:clamp(22px,6vw,32px);background:white;box-shadow:0 18px 54px #07183412}
h1{font-size:23px;margin:0 0 30px;text-align:center;letter-spacing:-.7px}
span,a{color:#204cce}input,button{display:block;width:100%;min-height:52px;font:inherit;border:1px solid #dce1ec;border-radius:14px;padding:14px;margin:8px 0 18px}
input{background:#f5f7fb;color:#171c35;font-size:17px}
button{color:white;background:#204cce;border:0;font-weight:600;cursor:pointer}
a{display:block;text-align:center;font-size:14px;text-decoration:none}
[role=alert]{color:#a22439;font-size:14px}button:disabled{opacity:.6}
`;

export function entryPage(marker, status=200, recovery=false) {
  const salt = /^[A-Za-z0-9+/]{22}==$/.test(marker) ? marker : "";
  return new Response(`<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Вход · CAPITAL OS</title><style>${entryStyle}</style>
<script defer src="/auth/entry.js"></script></head><body>
<form method="post" data-marker="${salt}" data-recovery="${recovery}">
<h1>CAPITAL OS<span>.</span></h1>
${recovery ? (salt ? `<label>Ключ восстановления<input name="password" type="password" autocomplete="off" required maxlength="128" spellcheck="false"></label><p role="alert"></p><button disabled>Открыть журнал</button>` : `<p>Резервный ключ ещё не подключён для входа с нового устройства.</p><p>Откройте журнал на прежнем устройстве и подключите ключ в разделе «Ещё → Безопасность». Не очищайте данные браузера.</p>`) : salt ? `<label>Логин<input name="username" value="owner" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>
<label>Пароль<input name="password" type="password" minlength="12" maxlength="512" required autocomplete="current-password"></label>
<p role="alert"></p>
<button disabled>Войти</button>` : `<p>Единый вход ещё не подключён</p><p>Откройте журнал в прежнем браузере с мастер-фразой и дождитесь синхронизации. Затем обновите эту страницу.</p><p>Если прежний браузер недоступен, используйте восстановление. Не создавайте новый журнал.</p>`}
${recovery ? `<a href="/">Вернуться ко входу</a>` : `<a href="/auth/recover">Восстановить доступ</a>`}
</form></body></html>`, {status, headers:{
    "Content-Type":"text/html; charset=utf-8",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  }});
}

// Load the private entry module only after authorization. No password in
// storage, navigation, cookies or HTTP bodies. Drop the handoff on page hide.
export const entryScript = String.raw`
(() => {
  const form=document.querySelector("form[data-marker]");
  if (!form || !form.dataset.marker) return;
  const button=form.querySelector("button");
  const error=form.querySelector("[role=alert]");
  const marker=form.dataset.marker;
  const recovery=form.dataset.recovery==="true";
  let generation=0;
  document.addEventListener("visibilitychange",()=>{ if(document.hidden) generation++; });
  form.onsubmit=async event=>{
    event.preventDefault();
    if(button.disabled) return;
    if(!marker){
      error.textContent="Облачная копия пока не подключена. Используйте восстановление доступа.";
      return;
    }
    const turn=++generation;
    const valid=()=>!document.hidden && turn===generation;
    const password=recovery ? form.elements.password.value.trim() : form.elements.password.value;
    form.elements.password.value="";
    button.disabled=true;
    error.textContent="";
    try {
      if(!recovery && form.elements.username.value.trim().toLowerCase()!=="owner"){error.textContent="Проверьте логин. Для личного журнала используется owner.";return;}
      const utf=new TextEncoder();
      const key=await crypto.subtle.importKey("raw",utf.encode(password),"PBKDF2",false,["deriveBits"]);
      const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",iterations:600000,
        salt:utf.encode((recovery?"CAPITAL-OS/recovery/v1/":"CAPITAL-OS/account/v1/")+marker)},key,256);
      const proof=Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,"0")).join("");
      if(!valid()) return;
      const response=await fetch(recovery?"/auth/recover":"/auth/account",{method:"POST",cache:"no-store",redirect:"error",
        headers:{"X-Capital-Proof":proof,"X-Capital-Marker":marker},signal:AbortSignal.timeout(12000)});
      if(response.status===429){error.textContent="Слишком много попыток. Попробуйте через минуту.";return;}
      if(response.status===409){location.replace("/");return;}
      if(response.status===401){error.textContent=recovery?"Проверьте ключ восстановления.":"Проверьте логин owner и мастер-фразу журнала.";return;}
      if(response.status!==204) throw Error();
      const html=await fetch("/",{cache:"no-store",redirect:"error"});
      if(!html.ok) throw Error();
      const doc=new DOMParser().parseFromString(await html.text(),"text/html");
      const module=doc.querySelector('script[type="module"][src]');
      if(!module || !doc.getElementById("root") || !valid()) throw Error();
      const url=new URL(module.getAttribute("src"),location.origin);
      if(url.origin!==location.origin || !url.pathname.startsWith("/assets/")) throw Error();
      history.replaceState(null,"","/");
      document.head.replaceChildren(...doc.head.querySelectorAll("meta,title,link,style"));
      document.body.replaceWith(doc.body);
      document.body.dataset.accountOpening="1";
      const drop=()=>{
        document.removeEventListener("capital-ready",handoff);
        document.removeEventListener("visibilitychange",cancel);
        clearTimeout(timer);
        delete document.body.dataset.accountOpening;
      };
      const cancel=()=>{
        if(document.hidden) drop();
      };
      const handoff=()=>{
        drop();
        if(valid()) document.dispatchEvent(new CustomEvent("capital-open",{detail:{password,recovery}}));
      };
      const timer=setTimeout(()=>{drop();location.replace("/");},20000);
      document.addEventListener("visibilitychange",cancel);
      document.addEventListener("capital-ready",handoff,{once:true});
      await import(url.href);
      navigator.serviceWorker?.register("/sw.js").catch(()=>{});
    } catch {
      if(!form.isConnected){ location.replace("/"); return; }
      error.textContent="Не удалось подключиться к серверу. Проверьте сеть и обновите страницу.";
    } finally { button.disabled=false; }
  };
  button.disabled=false;
})();
`;
