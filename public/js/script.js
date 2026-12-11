(() => {
  'use strict';
  const token = document.querySelector('meta[name="csrf-token"]')?.content;
  document.addEventListener('submit', event => {
    const form = event.target;
    if (!form.matches('.auth-wrap form, .narrow form')) return;
    if (form.dataset.submitting === 'yes') {
      event.preventDefault();
      return;
    }
    form.dataset.submitting = 'yes';
    const button = form.querySelector('button[type="submit"], button:not([type])');
    if (button) {
      const action = String(form.getAttribute('action') || '');
      button.dataset.originalText = button.textContent;
      button.textContent = form.dataset.loadingLabel || (action === '/signup'
        ? 'Creating account...'
        : action === '/login' || action.endsWith('/login')
          ? 'Signing in...'
          : action === '/reset-password' || action.startsWith('/reset-password/')
            ? 'Resetting password...'
            : 'Requesting reset link...');
      button.dataset.loading = 'true';
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
    }
  });
  function toast(message, type = 'info') {
    const el = document.getElementById('toast');
    el.replaceChildren();
    const icon = document.createElement('span');
    icon.textContent = type === 'error' ? '!' : type === 'success' ? '✓' : 'i';
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = message;
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'dismiss';
    dismiss.setAttribute('aria-label', 'Dismiss notification');
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => { el.hidden = true; });
    el.className = `toast-${type}`;
    el.append(icon, text, dismiss);
    el.hidden = false;
    clearTimeout(el.dismissTimer);
    el.dismissTimer = setTimeout(() => { el.hidden = true; }, 4500);
  }
  document.querySelector('.menu-toggle')?.addEventListener('click', event => { const open = document.getElementById('nav-links').classList.toggle('open'); event.currentTarget.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', event => {
    if (event.target.closest('.dismiss')) event.target.closest('.notice').remove();
    if (event.target.closest('#print-receipt')) window.print();
    const openMenu = document.querySelector('.account-menu[open]');
    if (openMenu && !event.target.closest('.account-menu')) openMenu.removeAttribute('open');
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.dataset.confirm && !window.confirm(form.dataset.confirm)) { event.preventDefault(); return; }
    if (!form.matches('.wishlist-form')) return;
    event.preventDefault(); const button = form.querySelector('button'); button.disabled = true;
    try {
      const response = await fetch(form.getAttribute('action'), { method: 'POST', headers: { 'x-csrf-token': token, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(new FormData(form)) });
      if (response.redirected) { window.location.assign(response.url); return; }
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Unable to update wishlist.');
      form.elements.action.value = data.saved ? 'remove' : 'save'; button.setAttribute('aria-pressed', String(data.saved));
      button.textContent = form.classList.contains('inline') ? (data.saved ? '♥ Saved' : '♡ Save stay') : (data.saved ? '♥' : '♡');
      button.setAttribute('aria-label', data.saved ? 'Remove from wishlist' : 'Save to wishlist'); toast(data.saved ? 'Saved to your wishlist.' : 'Removed from your wishlist.');
    } catch (err) { toast(err.message, 'error'); } finally { button.disabled = false; }
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!form.matches('[data-booking-form]')) return;
    event.preventDefault();
    const button = form.querySelector('button');
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Processing booking...';
    button.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'x-csrf-token': token, accept: 'application/json' },
        body: new URLSearchParams(new FormData(form))
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      toast(data.message, 'success');
      window.location.assign(data.redirect);
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
      button.textContent = originalText;
      button.removeAttribute('aria-busy');
    }
  });
  function taxes() {
    const toggle = document.getElementById('tax-toggle'); if (!toggle) return;
    try { toggle.checked = localStorage.getItem('nobivilla-tax') === 'true'; } catch { /* Storage can be disabled. */ }
    const update = () => {
      document.querySelectorAll('[data-price]').forEach(el => { el.textContent = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(toggle.checked ? el.dataset.tax : el.dataset.price)); });
      document.getElementById('tax-caption').textContent = toggle.checked ? 'Nightly price includes configured test tax; cleaning and service fees are shown at checkout.' : 'Nightly rates exclude stay fees. Full totals are shown before confirmation.';
      try { localStorage.setItem('nobivilla-tax', String(toggle.checked)); } catch { /* Storage can be disabled. */ }
    };
    toggle.addEventListener('change', update); update();
  }
  taxes();
  const imagePicker = document.querySelector('[data-image-picker]');
  if (imagePicker) {
    const preview = document.querySelector('[data-image-preview]');
    const renderImages = () => {
      preview.replaceChildren();
      [...imagePicker.files].forEach((file, index) => {
        const item = document.createElement('div');
        item.className = 'image-preview-item';
        const image = document.createElement('img');
        image.src = URL.createObjectURL(file);
        image.alt = file.name;
        image.addEventListener('load', () => URL.revokeObjectURL(image.src), { once: true });
        const label = document.createElement('label');
        label.className = 'check';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'coverImage';
        radio.value = String(index);
        const hasExistingCover = Boolean(document.querySelector('input[name="existingCover"]'));
        radio.checked = !hasExistingCover && index === 0;
        radio.addEventListener('change', () => {
          if (radio.checked) {
            document.querySelectorAll('input[name="existingCover"]').forEach(el => { el.checked = false; });
          }
        });
        label.append(radio, 'Cover');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'secondary';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => {
          const transfer = new DataTransfer();
          [...imagePicker.files].forEach((candidate, candidateIndex) => {
            if (candidateIndex !== index) transfer.items.add(candidate);
          });
          imagePicker.files = transfer.files;
          renderImages();
        });
        item.append(image, label, remove);
        preview.append(item);
      });
    };
    imagePicker.addEventListener('change', renderImages);
    document.querySelectorAll('input[name="existingCover"]').forEach(el => {
      el.addEventListener('change', () => {
        if (el.checked) document.querySelectorAll('input[name="coverImage"]').forEach(r => { r.checked = false; });
      });
    });
  }
  let activeSearch;
  async function search(url, push = true) {
    activeSearch?.abort(); activeSearch = new AbortController();
    const result = document.getElementById('results'); result.classList.add('loading'); result.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(url, { signal: activeSearch.signal });
      if (!response.ok) { window.location.assign(url); return; }
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      for (const selector of ['#results', '.categories', '#filter-form']) document.querySelector(selector).replaceWith(html.querySelector(selector));
      if (push) history.pushState({}, '', url); taxes(); syncCompare();
    } catch (err) { if (err.name !== 'AbortError') { toast('Search could not load. Please try again.'); result.classList.remove('loading'); result.removeAttribute('aria-busy'); } }
  }
  document.addEventListener('submit', event => { if(event.target.id === 'filter-form') { event.preventDefault(); const params = new URLSearchParams(new FormData(event.target)); for(const [k,v] of [...params]) if(!v) params.delete(k); search('/listings?' + params); } });
  document.addEventListener('click', event => { const link = event.target.closest('.categories a, .pagination a'); if(link && !event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); search(link.href); } });
  window.addEventListener('popstate', () => { if(document.getElementById('results')) search(location.href, false); });
  document.addEventListener('change', event => { if(event.target.name !== 'checkIn') return; const checkout = event.target.form?.elements.checkOut; if(checkout && event.target.value) { const d = new Date(event.target.value + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+1); checkout.min = d.toISOString().slice(0,10); } });
})();

let lookupTimer, lookupVersion=0, activeMatch=-1;
function closeSuggestions(){
  lookupVersion++;clearTimeout(lookupTimer);activeMatch=-1;
  const box=document.querySelector('#matches');if(box)box.hidden=true;
  document.querySelector('#stay-search')?.setAttribute('aria-expanded','false');
}
function recentTerms(){try{const terms=JSON.parse(localStorage.getItem('nv-searches')||'[]');return Array.isArray(terms)?terms.filter(t=>typeof t==='string').slice(0,5):[];}catch{return [];}}
function remember(value){if(value)try{localStorage.setItem('nv-searches',JSON.stringify([value,...recentTerms().filter(t=>t!==value)].slice(0,5)));}catch{}}
function suggest(input){
  closeSuggestions();
  const version=lookupVersion,term=input.value.trim(),box=document.querySelector('#matches');
  box.hidden=false;box.textContent='Loading suggestions…';input.setAttribute('aria-expanded','true');
  lookupTimer=setTimeout(async()=>{
    try{
      const response=await fetch('/listings/suggestions?q='+encodeURIComponent(term));
      if(!response.ok)throw Error();
      const items=await response.json();if(version!==lookupVersion || !input.isConnected)return;
      if(!term)items.unshift(...recentTerms().map(label=>({label,kind:'Recent search',url:'/listings?q='+encodeURIComponent(label)})));
      box.replaceChildren();
      for(const item of items.slice(0,7)){
        const link=document.createElement('a');link.href=item.url;link.setAttribute('role','option');
        if(item.image){const img=document.createElement('img');img.src=item.image;img.alt='';link.append(img);}
        const label=document.createElement('span'),pos=item.label.toLowerCase().indexOf(term.toLowerCase());
        if(term && pos>=0){const mark=document.createElement('mark');mark.textContent=item.label.slice(pos,pos+term.length);label.append(item.label.slice(0,pos),mark,item.label.slice(pos+term.length));}else label.textContent=item.label;
        const meta=document.createElement('small');meta.textContent=item.kind+(item.count?' · '+item.count+' stays · from INR '+item.price:'');link.append(label,meta);link.onclick=()=>remember(item.label);box.append(link);
      }
      if(!items.length)box.textContent='No matching stays or destinations.';
    }catch{if(version===lookupVersion)box.textContent='Suggestions unavailable. Press Enter to search.';}
  },300);
}
for(const event of ['input','focusin'])document.addEventListener(event,e=>{if(e.target.id==='stay-search')suggest(e.target);});
document.addEventListener('keydown',e=>{
  if(e.target.id!=='stay-search')return;
  const box=document.querySelector('#matches'),links=box.querySelectorAll('a');
  if(e.key==='Escape')closeSuggestions();
  if(box.hidden||!links.length)return;
  if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();activeMatch=(activeMatch+(e.key==='ArrowDown'?1:-1)+links.length)%links.length;links.forEach((a,i)=>a.setAttribute('aria-selected',String(activeMatch===i)));links[activeMatch].scrollIntoView({block:'nearest'});}
  if(e.key==='Enter'&&activeMatch>=0){e.preventDefault();links[activeMatch].click();}
});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#filter-form'))closeSuggestions();});
document.addEventListener('submit',e=>{if(e.target.id==='filter-form'){remember(e.target.elements.q.value.trim());closeSuggestions();}});
document.addEventListener('reset',e=>{if(e.target.id==='filter-form'){e.preventDefault();const input=e.target.elements.q;input.value='';input.focus();suggest(input);}});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-copy]');
  if(button){try{await navigator.clipboard.writeText(button.dataset.copy);button.textContent='Copied';}catch{button.textContent='Select the ID to copy';}}
});

let savedCompare=[];try{const value=JSON.parse(sessionStorage.getItem('nv-compared')||'[]');if(Array.isArray(value))savedCompare=value.filter(id=>/^[a-f0-9]{24}$/i.test(id)).slice(0,3);}catch{}
const compared=new Set(savedCompare);
function storeCompare(){try{sessionStorage.setItem('nv-compared',JSON.stringify([...compared]));}catch{}}
function syncCompare(){const link=document.getElementById('compare-link');if(link)link.href='/compare?ids='+Array.from(compared).join(',');document.querySelectorAll('[data-compare]').forEach(el=>el.checked=compared.has(el.dataset.compare));}
if(location.pathname==='/compare' && new URLSearchParams(location.search).has('ids')){
 compared.clear();
 new URLSearchParams(location.search).get('ids').split(',').filter(Boolean).slice(0,3).forEach(id=>compared.add(id));
 storeCompare();
}
syncCompare();
document.addEventListener('change',event=>{
 const id=event.target.dataset.compare;
 if(!id)return;
 if(event.target.checked && compared.size===3){event.target.checked=false;window.alert('Choose up to three stays.');return;}
 if(event.target.checked)compared.add(id);else compared.delete(id);
 storeCompare();
 const link=document.getElementById('compare-link');if(!link)return;link.href='/compare?ids='+Array.from(compared).join(',');link.textContent='Compare stays ('+compared.size+')';
});

document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-share]');if(!button)return;
 try{
  if(navigator.share)await navigator.share({title:document.title,url:location.href});
  else {await navigator.clipboard.writeText(location.href);button.textContent='Link copied';}
 }catch(error){if(error.name!=='AbortError'){button.textContent='Copy the address from your browser';}}
});
document.addEventListener('error',event=>{
 const img=event.target;if(img instanceof HTMLImageElement&&!img.src.endsWith('/images/property.svg'))img.src='/images/property.svg';
},true);
