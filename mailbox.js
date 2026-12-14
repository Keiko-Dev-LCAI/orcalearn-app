/* OrcaLearn class mailboxes. Keys stay in the browser. The server stores locked blobs only. */
(function(){
  var PIN_ITERS = 310000;
  var STUDENT_KEY = 'orcalearn_student_keys';
  var DONE_KEY = 'orcalearn_student_done';
  var FAIL_KEY = 'orcalearn_pin_fail';

  function $(id){ return document.getElementById(id); }

  function olSafeId(id){
    id = String(id || '');
    return /^[A-Za-z0-9_-]+$/.test(id) ? id : '';
  }

  function olStudentById(id){
    id = olSafeId(id);
    if(!id || typeof S === 'undefined' || !S || !S.students) return null;
    for(var i = 0; i < S.students.length; i++){
      if(S.students[i] && S.students[i].id === id) return S.students[i];
    }
    return null;
  }

  function olHasTeacherData(){
    if(typeof S === 'undefined' || !S) return false;
    return (S.students && S.students.length) || (S.plans && S.plans.length) || (S.quizHistory && S.quizHistory.length) || (S.assignments && S.assignments.length);
  }

  function olBytesToB64(bytes){
    var bin = '', chunk = 0x8000;
    for(var i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(bin);
  }

  function olB64ToBytes(s){
    var bin = atob(String(s || ''));
    var out = new Uint8Array(bin.length);
    for(var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function olRand(n){
    var a = new Uint8Array(n);
    crypto.getRandomValues(a);
    return a;
  }

  async function olPbkdf2(secret, salt){
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(secret)), 'PBKDF2', false, ['deriveBits']);
    var bits = await crypto.subtle.deriveBits({name:'PBKDF2', salt:salt, iterations:PIN_ITERS, hash:'SHA-256'}, base, 256);
    return new Uint8Array(bits);
  }

  async function olHkdf(keyBytes, info){
    var key = await crypto.subtle.importKey('raw', keyBytes, 'HKDF', false, ['deriveBits']);
    var bits = await crypto.subtle.deriveBits({
      name:'HKDF',
      hash:'SHA-256',
      salt:new Uint8Array(32),
      info:new TextEncoder().encode(info)
    }, key, 256);
    return new Uint8Array(bits);
  }

  async function olSha256Hex(bytes){
    var buf = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf)).map(function(b){ return b.toString(16).padStart(2, '0'); }).join('');
  }

  async function olAesPack(keyBytes, plain){
    var iv = olRand(12);
    var key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
    var ct = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv:iv}, key, plain));
    var raw = new Uint8Array(12 + ct.length);
    raw.set(iv, 0);
    raw.set(ct, 12);
    return {iv:olBytesToB64(iv), ct:olBytesToB64(ct), blob:olBytesToB64(raw)};
  }

  async function olAesDecrypt(keyBytes, blob){
    var raw = olB64ToBytes(blob);
    if(raw.length < 28) throw new Error('short');
    var key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
    var plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:raw.slice(0, 12)}, key, raw.slice(12));
    return new Uint8Array(plain);
  }

  async function olPost(path, body){
    var base = String(window.OL_MBOX_URL || '').replace(/\/$/, '');
    if(!base){
      if(window.toast) toast('Mailbox server is not set.', true);
      return null;
    }
    var res;
    try{
      res = await fetch(base + path, {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body)
      });
    }catch(e){
      return null;
    }
    var data = null;
    try{ data = await res.json(); }catch(e){}
    return {status:res.status, data:data};
  }

  function olLoadKeys(){
    try{
      var rows = JSON.parse(localStorage.getItem(STUDENT_KEY) || '[]');
      return Array.isArray(rows) ? rows : [];
    }catch(e){ return []; }
  }

  function olSaveKeys(rows){
    localStorage.setItem(STUDENT_KEY, JSON.stringify(rows));
  }

  function olFailMap(){
    try{
      var o = JSON.parse(localStorage.getItem(FAIL_KEY) || '{}');
      return o && typeof o === 'object' ? o : {};
    }catch(e){ return {}; }
  }

  function olPinWait(id){
    var row = olFailMap()[id];
    if(!row || !row.until) return 0;
    return Math.max(0, row.until - Date.now());
  }

  function olPinFail(id){
    var all = olFailMap();
    var row = all[id] || {n:0, until:0};
    row.n = (row.n || 0) + 1;
    if(row.n >= 5){
      var wait = 30000 * Math.pow(2, row.n - 5);
      row.until = Date.now() + wait;
    }
    all[id] = row;
    localStorage.setItem(FAIL_KEY, JSON.stringify(all));
    return row;
  }

  function olPinClear(id){
    var all = olFailMap();
    delete all[id];
    localStorage.setItem(FAIL_KEY, JSON.stringify(all));
  }

  function olConfirm(msg){
    if(window._olConfirm === 'yes') return true;
    if(window._olConfirm === 'no') return false;
    return confirm(msg);
  }

  function olAsk(msg){
    if(typeof window._olBackupPass === 'string') return window._olBackupPass;
    return prompt(msg);
  }

  function olEnsureScreens(){
    if($('ol-student')) return;
    var style = document.createElement('style');
    style.textContent = '#ol-student,#ol-welcome,#ol-setup{display:none;position:fixed;inset:0;z-index:70;background:#f5f3ff;overflow:auto;font-family:Inter,system-ui,sans-serif;color:#14152C}'
      + '#ol-welcome{z-index:85}#ol-setup{z-index:75}'
      + '.ol-screen{max-width:720px;margin:0 auto;padding:28px 20px 40px}'
      + '.ol-screen h1{font-size:28px;margin:0 0 8px}'
      + '.ol-screen p{line-height:1.5}'
      + '.ol-name-btn,.ol-pin-key{font:inherit}'
      + '.ol-names{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}'
      + '.ol-name-btn{background:#fff;border:1px solid #CCCEEF;border-radius:14px;padding:14px 18px;font-weight:800;cursor:pointer}'
      + '.ol-pin-pad{display:grid;grid-template-columns:repeat(3,72px);gap:8px;margin:12px 0}'
      + '.ol-pin-key{height:56px;border-radius:12px;border:1px solid #CCCEEF;background:#fff;font-size:20px;font-weight:800;cursor:pointer}'
      + '.ol-cards{display:flex;flex-direction:column;gap:10px;margin-top:14px}'
      + '.ol-card{text-align:left;background:#fff;border:1px solid #CCCEEF;border-radius:14px;padding:14px 16px;cursor:pointer;font-weight:700}'
      + '.ol-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}';
    document.head.appendChild(style);
    ['ol-student','ol-welcome','ol-setup'].forEach(function(id){
      var n = document.createElement('div');
      n.id = id;
      document.body.appendChild(n);
    });
    var input = document.createElement('input');
    input.id = 'ol-backup-file';
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.style.display = 'none';
    input.addEventListener('change', function(){ olOnBackupFile(input); });
    document.body.appendChild(input);
  }

  function olHide(node){ if(node) node.style.display = 'none'; }

  function olShow(node){ if(node) node.style.display = 'block'; }

  window.olBlockEnter = function(){
    if(window._olShareFirst) return false;
    if(!olHasTeacherData()) return false;
    try{ if(sessionStorage.getItem('ol_teacher_ok') === '1') return false; }catch(e){}
    olShowWelcome();
    return true;
  };

  function olShowWelcome(){
    olEnsureScreens();
    olHide($('ol-student'));
    olHide($('ol-setup'));
    var root = $('ol-welcome');
    var hasPin = !!(S.teacherPin && S.teacherPin.salt && S.teacherPin.hash);
    root.innerHTML = '<div class="ol-screen"><h1>Welcome back</h1>'
      + '<p>This keeps kids out of the grade book on a shared computer. It is not a password for your data.</p>'
      + (hasPin ? '<label class="form-label">Teacher PIN</label><input id="ol-welcome-pin" class="form-input" inputmode="numeric" maxlength="8" autocomplete="off">' : '')
      + '<p id="ol-welcome-msg" class="text-muted"></p>'
      + '<div class="ol-actions"><button type="button" class="btn btn-primary" id="ol-welcome-go">Continue</button>'
      + '<button type="button" class="btn btn-outline" id="ol-welcome-wallet">Connect wallet for Premium</button>'
      + '<button type="button" class="btn btn-secondary" id="ol-welcome-set">Set a teacher PIN</button></div>'
      + '<div id="ol-pin-setup" style="display:none;margin-top:14px"><p>Pick a PIN of 4 to 8 digits.</p>'
      + '<input id="ol-new-pin" class="form-input" inputmode="numeric" maxlength="8" autocomplete="off">'
      + '<input id="ol-new-pin2" class="form-input" inputmode="numeric" maxlength="8" autocomplete="off" style="margin-top:8px">'
      + '<button type="button" class="btn btn-primary" id="ol-save-teacher-pin" style="margin-top:8px">Save PIN</button></div></div>';
    $('ol-welcome-go').onclick = olWelcomeContinue;
    $('ol-welcome-wallet').onclick = function(){ if(window.connectWallet) connectWallet(); };
    $('ol-welcome-set').onclick = function(){ $('ol-pin-setup').style.display = 'block'; };
    $('ol-save-teacher-pin').onclick = olSaveTeacherPin;
    olShow(root);
  }

  async function olSaveTeacherPin(){
    var a = String($('ol-new-pin').value || '');
    var b = String($('ol-new-pin2').value || '');
    if(!/^\d{4,8}$/.test(a) || a !== b){
      if(window.toast) toast('Type the same PIN twice, 4 to 8 digits.', true);
      return;
    }
    var salt = olRand(16);
    var bits = await olPbkdf2(a, salt);
    S.teacherPin = {salt:olBytesToB64(salt), hash:await olSha256Hex(bits)};
    if(window.saveData) saveData();
    olPinClear('teacher');
    if(window.toast) toast('Teacher PIN saved on this computer.');
    olShowWelcome();
  }

  async function olWelcomeContinue(){
    if(S.teacherPin && S.teacherPin.salt && S.teacherPin.hash){
      var wait = olPinWait('teacher');
      var msg = $('ol-welcome-msg');
      if(wait > 0){
        if(msg) msg.textContent = 'Wait ' + Math.ceil(wait / 1000) + ' seconds, then try again.';
        return;
      }
      var pin = String(($('ol-welcome-pin') && $('ol-welcome-pin').value) || '');
      var ok = false;
      try{
        var bits = await olPbkdf2(pin, olB64ToBytes(S.teacherPin.salt));
        ok = (await olSha256Hex(bits)) === S.teacherPin.hash;
      }catch(e){ ok = false; }
      if(!ok){
        olPinFail('teacher');
        if(msg) msg.textContent = olPinWait('teacher') ? 'Too many tries. Wait and try again.' : 'Wrong PIN.';
        return;
      }
      olPinClear('teacher');
    }
    try{ sessionStorage.setItem('ol_teacher_ok', '1'); }catch(e){}
    olHide($('ol-welcome'));
    if(window.enterApp) enterApp();
  }

  function olParseSetup(hash){
    var m = String(hash || '').match(/^#olk1=(.*)$/);
    if(!m) return null;
    try{
      var obj = JSON.parse(new TextDecoder().decode(b64urlToBytes(m[1])));
      if(!obj || obj.v !== 1 || typeof obj.name !== 'string' || !obj.name.trim() || obj.name.length > 80) return null;
      if(b64urlToBytes(obj.mbox).length !== 16 || b64urlToBytes(obj.k).length !== 32) return null;
      return {
        v:1,
        mbox:obj.mbox,
        k:obj.k,
        name:obj.name.trim(),
        grade:Number(obj.grade) || 0,
        from:typeof obj.from === 'string' ? obj.from.slice(0, 40) : ''
      };
    }catch(e){ return null; }
  }

  function olShowPinSetup(pack){
    olEnsureScreens();
    window._olSetupPack = pack;
    olHide($('ol-student'));
    olHide($('ol-welcome'));
    var root = $('ol-setup');
    root.innerHTML = '<div class="ol-screen"><h1></h1><p>Pick a PIN of 4 to 8 digits and type it twice. This PIN stays on this computer. Your teacher never sees it.</p>'
      + '<input id="ol-set-pin" class="form-input" inputmode="numeric" maxlength="8" autocomplete="off">'
      + '<input id="ol-set-pin2" class="form-input" inputmode="numeric" maxlength="8" autocomplete="off" style="margin-top:8px">'
      + '<div class="ol-actions"><button type="button" class="btn btn-primary" id="ol-set-pin-go">Save PIN</button></div></div>';
    root.querySelector('h1').textContent = pack.name;
    $('ol-set-pin-go').onclick = olSaveStudentPin;
    olShow(root);
  }

  async function olSaveStudentPin(){
    var pack = window._olSetupPack;
    if(!pack) return;
    var a = String($('ol-set-pin').value || '');
    var b = String($('ol-set-pin2').value || '');
    if(!/^\d{4,8}$/.test(a) || a !== b){
      if(window.toast) toast('Type the same PIN twice, 4 to 8 digits.', true);
      return;
    }
    var kek = await olPbkdf2(a, new TextEncoder().encode('ol-pin|' + pack.mbox));
    var wrapped = await olAesPack(kek, b64urlToBytes(pack.k));
    var rows = olLoadKeys().filter(function(r){ return r && r.mbox !== pack.mbox; });
    rows.push({v:1, mbox:pack.mbox, name:pack.name, grade:pack.grade || 0, from:pack.from || '', blob:wrapped.blob});
    olSaveKeys(rows);
    olPinClear(pack.mbox);
    window._olUnlocked = {mbox:pack.mbox, k:b64urlToBytes(pack.k), name:pack.name, grade:pack.grade || 0, from:pack.from || ''};
    window._olSetupPack = null;
    olHide($('ol-setup'));
    await olShowInbox();
  }

  function olShowStudent(){
    olEnsureScreens();
    window._olStudentMode = true;
    olHide($('ol-welcome'));
    olHide($('ol-setup'));
    if(window._olUnlocked){
      olShowInbox();
      return;
    }
    var root = $('ol-student');
    var rows = olLoadKeys();
    root.innerHTML = '<div class="ol-screen"><h1>Who\'s learning today?</h1><div class="ol-names" id="ol-name-list"></div></div>';
    var list = $('ol-name-list');
    rows.forEach(function(r){
      if(!r || !r.mbox) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ol-name-btn';
      b.textContent = String(r.name || 'Student');
      b.onclick = function(){ olAskPin(r.mbox); };
      list.appendChild(b);
    });
    olShow(root);
  }

  function olAskPin(mbox){
    var rows = olLoadKeys();
    var rec = null;
    for(var i = 0; i < rows.length; i++) if(rows[i] && rows[i].mbox === mbox) rec = rows[i];
    if(!rec) return;
    var root = $('ol-student');
    root.innerHTML = '<div class="ol-screen"><h1></h1><p>Type the PIN for this computer.</p>'
      + '<input id="ol-pin-entry" class="form-input" inputmode="numeric" maxlength="8" autocomplete="off">'
      + '<div class="ol-pin-pad" id="ol-pin-pad"></div>'
      + '<p id="ol-pin-msg" class="text-muted"></p>'
      + '<div class="ol-actions"><button type="button" class="btn btn-primary" id="ol-pin-go">Open</button>'
      + '<button type="button" class="btn btn-secondary" id="ol-pin-back">Not you? Switch student</button></div></div>';
    root.querySelector('h1').textContent = rec.name || 'Student';
    var pad = $('ol-pin-pad');
    [1,2,3,4,5,6,7,8,9,0].forEach(function(n){
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ol-pin-key';
      b.textContent = String(n);
      b.onclick = function(){
        var box = $('ol-pin-entry');
        if(box && box.value.length < 8) box.value += String(n);
      };
      pad.appendChild(b);
    });
    $('ol-pin-go').onclick = function(){ olSubmitPin(mbox); };
    $('ol-pin-back').onclick = function(){ window._olUnlocked = null; olShowStudent(); };
    olShow(root);
  }

  async function olSubmitPin(mbox){
    var wait = olPinWait(mbox);
    var msg = $('ol-pin-msg');
    if(wait > 0){
      if(msg) msg.textContent = 'Wait ' + Math.ceil(wait / 1000) + ' seconds, then try again.';
      return false;
    }
    var pin = String(($('ol-pin-entry') && $('ol-pin-entry').value) || '');
    var rec = null;
    olLoadKeys().forEach(function(r){ if(r && r.mbox === mbox) rec = r; });
    if(!rec) return false;
    try{
      var kek = await olPbkdf2(pin, new TextEncoder().encode('ol-pin|' + mbox));
      var plain = await olAesDecrypt(kek, rec.blob);
      if(plain.length !== 32) throw new Error('len');
      olPinClear(mbox);
      window._olUnlocked = {mbox:mbox, k:plain, name:rec.name, grade:rec.grade || 0, from:rec.from || ''};
      await olShowInbox();
      return true;
    }catch(e){
      olPinFail(mbox);
      if(msg) msg.textContent = olPinWait(mbox) ? 'Too many tries. Wait and try again.' : 'Wrong PIN.';
      return false;
    }
  }

  function olCardTitle(obj){
    var from = obj && obj.from ? String(obj.from) : '';
    if(obj && obj.t === 'quiz') return 'Quiz: ' + (obj.topic ? String(obj.topic) : 'Quiz') + (from ? ', from ' + from : '');
    var title = obj && obj.title ? String(obj.title) : 'Lesson';
    return title + (from ? ', from ' + from : '');
  }

  async function olShowInbox(){
    olEnsureScreens();
    window._olStudentMode = true;
    olHide($('ol-setup'));
    olHide($('ol-welcome'));
    var unlocked = window._olUnlocked;
    var root = $('ol-student');
    root.innerHTML = '<div class="ol-screen"><h1></h1><p id="ol-inbox-status">Looking for work…</p><div class="ol-cards" id="ol-inbox"></div>'
      + '<div class="ol-actions"><button type="button" class="btn btn-primary" id="ol-refresh">Check again</button><button type="button" class="btn btn-secondary" id="ol-switch">Not you? Switch student</button>'
      + '<button type="button" class="btn btn-outline" id="ol-remove">Remove this student from this computer</button></div></div>';
    root.querySelector('h1').textContent = unlocked ? unlocked.name : 'Student';
    $('ol-refresh').onclick = function(){ olShowInbox(); };
    $('ol-switch').onclick = function(){ window._olUnlocked = null; window._olOpenItem = null; olShowStudent(); };
    $('ol-remove').onclick = olRemoveCurrent;
    olShow(root);
    if(!unlocked) return;
    var readTok = bytesToB64url(await olHkdf(unlocked.k, 'ol-read'));
    var listed = await olPost('/mbox/list', {mbox:unlocked.mbox, box:'in', tok:readTok});
    var status = $('ol-inbox-status');
    var box = $('ol-inbox');
    if(!listed || listed.status !== 200 || !Array.isArray(listed.data)){
      if(status) status.textContent = 'Could not open the mailbox. Try again in a minute.';
      return;
    }
    var done = [];
    try{ done = JSON.parse(localStorage.getItem(DONE_KEY) || '[]'); }catch(e){ done = []; }
    if(!Array.isArray(done)) done = [];
    var shown = 0;
    for(var i = 0; i < listed.data.length; i++){
      var item = listed.data[i];
      if(!item || done.indexOf(item.id) !== -1) continue;
      var got = await olPost('/mbox/get', {mbox:unlocked.mbox, box:'in', id:item.id, tok:readTok});
      if(!got || got.status !== 200 || !got.data || typeof got.data.blob !== 'string') continue;
      var obj = null;
      try{ obj = JSON.parse(new TextDecoder().decode(await olAesDecrypt(unlocked.k, got.data.blob))); }catch(e){ obj = null; }
      if(!obj) continue;
      shown++;
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'ol-card';
      card.textContent = olCardTitle(obj);
      (function(id, payload){
        card.onclick = function(){ olOpenItem(id, payload); };
      })(item.id, obj);
      box.appendChild(card);
    }
    if(status) status.textContent = shown ? 'Tap one to start.' : 'Nothing waiting right now.';
  }

  function olOpenItem(id, obj){
    window._olStudentMode = true;
    window._olOpenItem = {id:id};
    if(window.openShareObject) openShareObject(obj);
  }

  function olMarkDone(id){
    if(!id) return;
    var done = [];
    try{ done = JSON.parse(localStorage.getItem(DONE_KEY) || '[]'); }catch(e){ done = []; }
    if(!Array.isArray(done)) done = [];
    if(done.indexOf(id) === -1) done.push(id);
    if(done.length > 200) done = done.slice(done.length - 200);
    localStorage.setItem(DONE_KEY, JSON.stringify(done));
  }

  async function olPutOut(obj){
    var unlocked = window._olUnlocked;
    if(!unlocked) return false;
    var packed = await olAesPack(unlocked.k, new TextEncoder().encode(JSON.stringify(obj)));
    if(packed.blob.length > 300 * 1024){
      if(window.toast) toast('This is too big to send.', true);
      return false;
    }
    var tok = bytesToB64url(await olHkdf(unlocked.k, 'ol-write'));
    var put = await olPost('/mbox/put', {mbox:unlocked.mbox, box:'out', tok:tok, blob:packed.blob});
    if(!put || put.status !== 200){
      if(window.toast) toast('Could not send. Your work is still here.', true);
      return false;
    }
    var itemId = window._olOpenItem && window._olOpenItem.id;
    if(itemId){
      var del = await olPost('/mbox/del', {mbox:unlocked.mbox, box:'in', id:itemId, tok:tok});
      if(!del || (del.status !== 200 && del.status !== 404)){
        if(window.toast) toast('Sent, but the assignment is still in the inbox.', true);
      }
      olMarkDone(itemId);
    }
    return true;
  }

  window.olSendQuizToTeacher = async function(){
    if(!window.GUEST || !window.currentResultObject) return;
    var note = $('ol-sent-note');
    var ok = await olPutOut(currentResultObject());
    if(ok && note) note.textContent = 'Sent to your teacher ✓';
  };

  window.olSendLessonToTeacher = async function(){
    if(!window.GUEST || !GUEST.payload) return;
    var note = '';
    if($('ol-lesson-note') && window.shareNoteText) note = shareNoteText($('ol-lesson-note').value);
    var payload = GUEST.payload;
    var ok = await olPutOut({t:'lesson-done', v:1, sid:payload.sid || '', title:payload.title || '', note:note});
    if(!ok) return;
    var hold = $('ol-lesson-sent');
    if(hold) hold.textContent = 'Sent to your teacher ✓';
    else if(window.toast) toast('Sent to your teacher ✓');
  };

  function olRemoveCurrent(){
    var unlocked = window._olUnlocked;
    if(!unlocked) return;
    if(!olConfirm('Remove ' + unlocked.name + ' from this computer? This does not delete the mailbox.')) return;
    olSaveKeys(olLoadKeys().filter(function(r){ return r && r.mbox !== unlocked.mbox; }));
    window._olUnlocked = null;
    if(!olLoadKeys().length){
      olHide($('ol-student'));
      window._olStudentMode = false;
      if($('landing')) $('landing').style.display = '';
      return;
    }
    olShowStudent();
  }

  function olSetupLink(student){
    var obj = {v:1, mbox:student.mbox, k:student.k, name:String(student.name || ''), grade:Number(student.grade) || 0};
    if(student.mailFrom) obj.from = String(student.mailFrom).slice(0, 40);
    return 'https://orcalearn.ai/#olk1=' + bytesToB64url(new TextEncoder().encode(JSON.stringify(obj)));
  }

  window.olShowSetup = function(id){
    var student = olStudentById(id);
    if(!student || !student.mbox || !student.k){
      if(window.toast) toast('Set up their computer first.', true);
      return;
    }
    var link = olSetupLink(student);
    var body = $('share-modal-body');
    var foot = $('share-modal-footer');
    if(!body || !foot || !window.openModal) return;
    body.innerHTML = '<p class="plan-p">Open this on your student\'s computer once. They pick a PIN. After that they just open orcalearn.ai.</p>'
      + '<textarea id="ol-setup-link" class="form-textarea" readonly style="min-height:88px"></textarea>'
      + '<p class="text-muted">Treat this like a house key. Show it only on screen or in person. If it leaks, use Reset.</p>'
      + '<img id="ol-setup-qr" alt="Setup QR" width="220" height="220" style="margin-top:8px">';
    $('ol-setup-link').value = link;
    try{
      var qr = qrcode(0, 'M');
      qr.addData(link);
      qr.make();
      $('ol-setup-qr').src = qr.createDataURL(4, 0);
    }catch(e){
      $('ol-setup-qr').style.display = 'none';
    }
    foot.innerHTML = '<button type="button" class="btn btn-secondary" onclick="closeModal(\'modal-share\')">Close</button>';
    openModal('modal-share');
  };

  window.olSetupStudent = function(id){
    var student = olStudentById(id);
    if(!student) return;
    if(student.mbox && student.k){
      olShowSetup(id);
      return;
    }
    var safe = olSafeId(student.id);
    var body = $('share-modal-body');
    var foot = $('share-modal-footer');
    if(!body || !foot) return;
    body.innerHTML = '<p class="plan-p">Open this on your student\'s computer once. They pick a PIN. After that they just open orcalearn.ai.</p>'
      + '<div class="form-group"><label class="form-label">Your name on their screen (optional)</label><input id="ol-mail-from" class="form-input" maxlength="40"></div>';
    foot.innerHTML = '<button type="button" class="btn btn-secondary" onclick="closeModal(\'modal-share\')">Cancel</button>'
      + '<button type="button" class="btn btn-primary" id="ol-create-mbox">Create mailbox</button>';
    $('ol-create-mbox').onclick = function(){ olCreateMailbox(safe); };
    openModal('modal-share');
  };

  async function olCreateMailbox(id){
    var student = olStudentById(id);
    if(!student || (student.mbox && student.k)) return;
    var from = String(($('ol-mail-from') && $('ol-mail-from').value) || '').trim().slice(0, 40);
    var k = olRand(32);
    var mbox = bytesToB64url(olRand(16));
    var readTok = await olHkdf(k, 'ol-read');
    var writeTok = await olHkdf(k, 'ol-write');
    var res = await olPost('/mbox/create', {
      mbox:mbox,
      readHash:await olSha256Hex(readTok),
      writeHash:await olSha256Hex(writeTok)
    });
    if(!res || res.status !== 200){
      if(window.toast) toast('Could not set up the mailbox.', true);
      return;
    }
    student.k = bytesToB64url(k);
    student.mbox = mbox;
    if(from) student.mailFrom = from;
    else delete student.mailFrom;
    if(window.saveData) saveData();
    if(window.renderStudents) renderStudents();
    olShowSetup(student.id);
  }

  window.olDestroyMailbox = async function(student){
    if(!student || !student.mbox || !student.k) return true;
    try{
      var tok = bytesToB64url(await olHkdf(b64urlToBytes(student.k), 'ol-write'));
      var res = await olPost('/mbox/destroy', {mbox:student.mbox, tok:tok});
      if(!res) return false;
      return res.status === 200 || res.status === 404;
    }catch(e){
      return false;
    }
  };

  window.olResetStudent = async function(id){
    var student = olStudentById(id);
    if(!student) return;
    if(!olConfirm('Reset this student\'s computer? The old link stops working. There is no way to recover the old mailbox.')) return;
    if(student.mbox && student.k){
      var ok = await olDestroyMailbox(student);
      if(!ok){
        if(window.toast) toast('Could not reset. The old mailbox is still there.', true);
        return;
      }
    }
    delete student.mbox;
    delete student.k;
    if(window.saveData) saveData();
    olSetupStudent(student.id);
  };

  window.olDeliverToMailbox = async function(payload, studentId){
    var student = olStudentById(studentId);
    if(!student || !student.k || !student.mbox){
      if(window.toast) toast('Set up their computer first.', true);
      return;
    }
    var k = b64urlToBytes(student.k);
    var packed = await olAesPack(k, new TextEncoder().encode(JSON.stringify(payload)));
    if(packed.blob.length > 300 * 1024){
      if(window.toast) toast('This is too big for a mailbox.', true);
      return;
    }
    var tok = bytesToB64url(await olHkdf(k, 'ol-write'));
    var res = await olPost('/mbox/put', {mbox:student.mbox, box:'in', tok:tok, blob:packed.blob});
    if(!res || res.status !== 200){
      if(window.toast) toast(res && res.status === 429 ? 'Too many sends. Try again later.' : 'Could not send to the mailbox.', true);
      return;
    }
    if(window.closeModal) closeModal('modal-share');
    if(window.toast) toast('Sent to ' + esc(student.name) + "'s mailbox.");
  };

  window.olChooseMailboxSend = function(id, kind){
    window._olSendMode = 'mailbox';
    window._olSendStudent = olSafeId(id);
    if(kind === 'lesson' && window.confirmLessonShare) confirmLessonShare();
    else if(window.confirmQuizShare) confirmQuizShare();
  };

  function olAcceptLessonDone(obj){
    var sid = String(obj && obj.sid || '');
    var row = (S.assignments || []).find(function(a){ return a && a.aid === sid && a.type === 'lesson'; });
    if(!row || row.status === 'returned') return false;
    row.status = 'returned';
    row.returnedAt = Date.now();
    var note = window.shareNoteText ? shareNoteText(typeof obj.note === 'string' ? obj.note : '') : '';
    if(note) row.note = note;
    if(window.saveData) saveData();
    if(window.renderStudents) renderStudents();
    if(window.toast) toast('Lesson marked done.');
    return true;
  }

  window.olCheckMailboxes = async function(force){
    if(!olHasTeacherData()) return;
    if(!force){
      var last = 0;
      try{ last = Number(sessionStorage.getItem('ol_mbox_check') || 0); }catch(e){}
      if(Date.now() - last < 5 * 60 * 1000) return;
    }
    try{ sessionStorage.setItem('ol_mbox_check', String(Date.now())); }catch(e){}
    var any = false;
    var students = (S.students || []).slice();
    for(var i = 0; i < students.length; i++){
      var student = students[i];
      if(!student || !student.mbox || !student.k) continue;
      var k = b64urlToBytes(student.k);
      var readTok = bytesToB64url(await olHkdf(k, 'ol-read'));
      var writeTok = bytesToB64url(await olHkdf(k, 'ol-write'));
      var listed = await olPost('/mbox/list', {mbox:student.mbox, box:'out', tok:readTok});
      if(!listed || listed.status !== 200 || !Array.isArray(listed.data)) continue;
      for(var j = 0; j < listed.data.length; j++){
        var item = listed.data[j];
        var got = await olPost('/mbox/get', {mbox:student.mbox, box:'out', id:item.id, tok:readTok});
        if(!got || got.status !== 200 || !got.data || typeof got.data.blob !== 'string') continue;
        var obj = null;
        try{ obj = JSON.parse(new TextDecoder().decode(await olAesDecrypt(k, got.data.blob))); }catch(e){ obj = null; }
        if(!obj) continue;
        var drop = false;
        if(obj.t === 'result' && window.acceptResult){
          var row = (S.assignments || []).find(function(a){ return a && a.aid === obj.aid; });
          acceptResult(obj);
          var row2 = (S.assignments || []).find(function(a){ return a && a.aid === obj.aid; });
          drop = !!(row2 && row2.status === 'returned') || !!(row && row.status === 'returned');
        }else if(obj.t === 'lesson-done'){
          drop = true;
          olAcceptLessonDone(obj);
        }
        if(drop){
          await olPost('/mbox/del', {mbox:student.mbox, box:'out', id:item.id, tok:writeTok});
          any = true;
        }
      }
    }
    if(force && !any && window.toast) toast('No new results.');
  };

  window.olMakeBackup = async function(pass){
    pass = String(pass || '');
    if(pass.length < 4) return '';
    if(window.saveData) saveData();
    var raw = localStorage.getItem(typeof LS_KEY === 'string' ? LS_KEY : 'orcalearn_v2_data') || '{}';
    var salt = olRand(16);
    var kek = await olPbkdf2(pass, salt);
    var packed = await olAesPack(kek, new TextEncoder().encode(raw));
    return JSON.stringify({v:1, salt:olBytesToB64(salt), iv:packed.iv, ct:packed.ct});
  };

  window.olApplyBackup = async function(text, pass){
    var obj = JSON.parse(String(text || ''));
    if(!obj || obj.v !== 1) return false;
    var kek = await olPbkdf2(String(pass || ''), olB64ToBytes(obj.salt));
    var iv = olB64ToBytes(obj.iv);
    var ct = olB64ToBytes(obj.ct);
    var key = await crypto.subtle.importKey('raw', kek, 'AES-GCM', false, ['decrypt']);
    var plain = new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM', iv:iv}, key, ct));
    var data = JSON.parse(plain);
    if(!data || typeof data !== 'object' || Array.isArray(data)) return false;
    localStorage.setItem(typeof LS_KEY === 'string' ? LS_KEY : 'orcalearn_v2_data', JSON.stringify(data));
    if(window._olNoReload){
      if(window.loadData) loadData();
      return true;
    }
    location.reload();
    return true;
  };

  window.olDownloadBackup = async function(){
    var pass = olAsk('Passphrase for the teacher backup (at least 4 characters)');
    if(!pass) return;
    var text = '';
    try{ text = await olMakeBackup(pass); }catch(e){ text = ''; }
    if(!text){
      if(window.toast) toast('Could not make the backup.', true);
      return;
    }
    var blob = new Blob([text], {type:'application/json'});
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'orcalearn-teacher-backup.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  };

  window.olRestoreBackup = function(){
    var input = $('ol-backup-file');
    if(!input) return;
    input.value = '';
    input.click();
  };

  window.olOnBackupFile = function(input){
    var file = input.files && input.files[0];
    input.value = '';
    if(!file) return;
    var reader = new FileReader();
    reader.onload = async function(){
      var pass = olAsk('Passphrase for this backup');
      if(!pass) return;
      var ok = false;
      try{ ok = await olApplyBackup(String(reader.result || ''), pass); }catch(e){ ok = false; }
      if(!ok && window.toast) toast('Could not restore that backup.', true);
    };
    reader.readAsText(file);
  };

  window.olBeforeBoot = async function(){
    olEnsureScreens();
    var hash = window._olShareHash || '';
    if(/^#olk1=/.test(hash)){
      try{ history.replaceState(null, '', location.pathname + location.search); }catch(e){}
      var pack = olParseSetup(hash);
      if(!pack){
        olEnsureScreens();
        var root = $('ol-setup');
        root.innerHTML = '<div class="ol-screen"><h1>This setup link is damaged.</h1><p>Ask the teacher for a new one.</p></div>';
        olShow(root);
        return true;
      }
      olShowPinSetup(pack);
      return true;
    }
    if(/^#(olr?)(\d+)=/.test(hash)){
      window._olShareFirst = true;
      return false;
    }
    if(olHasTeacherData()){
      olShowWelcome();
      return true;
    }
    if(olLoadKeys().length){
      olShowStudent();
      return true;
    }
    return false;
  };

  var previousStart = window.startFree;
  window.startFree = function(){
    if(window.olBlockEnter && olBlockEnter()) return;
    if(previousStart) return previousStart();
  };

  window.olShowStudent = olShowStudent;
  window.olMailboxReady = true;
  if(window._olReady) window._olReady();
})();
