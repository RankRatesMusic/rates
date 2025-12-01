/**********************************************
 RankRates Music — client-only demo
 - All metadata stored in localStorage key RANKRATES_META_v1
 - All binary media stored in IndexedDB (blobs) and rendered via URL.createObjectURL(blob)
 - "Public" visibility is only meaningful inside this browser/profile (localStorage + IndexedDB).
   For real multi-user public visibility, swap localStorage + IndexedDB for a server API (keys map well).
**********************************************/

/* ===========================
   Schema constants & helpers
   =========================== */
const META_KEY = 'RANKRATES_META_v1';
let META = null;

/* Public IDB helper (async). Uses a single object store "blobs". */
const IDB = (function(){
  const DB_NAME = 'RankRatesBlobs';
  const STORE = 'blobs';
  let db = null;
  async function open(){
    if(db) return db;
    return new Promise((res, rej)=>{
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e)=>{
        const d = e.target.result;
        if(!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      };
      req.onsuccess = ()=>{ db = req.result; res(db); };
      req.onerror = (ev)=> rej(ev);
    });
  }
  async function put(id, blob, meta=null){
    try{
      const d = await open();
      return new Promise((res, rej)=>{
        const tx = d.transaction(STORE, 'readwrite');
        tx.oncomplete = ()=> res(true);
        tx.onerror = (e)=> rej(e);
        tx.objectStore(STORE).put(blob, id);
      });
    }catch(e){ throw e; }
  }
  async function get(id){
    try{
      const d = await open();
      return new Promise((res, rej)=>{
        const tx = d.transaction(STORE,'readonly');
        const r = tx.objectStore(STORE).get(id);
        r.onsuccess = ()=> res(r.result || null);
        r.onerror = (e)=> rej(e);
      });
    }catch(e){ throw e; }
  }
  async function del(id){
    try{
      const d = await open();
      return new Promise((res, rej)=>{
        const tx = d.transaction(STORE,'readwrite');
        const r = tx.objectStore(STORE).delete(id);
        r.onsuccess = ()=> res(true);
        r.onerror = (e)=> rej(e);
      });
    }catch(e){ throw e; }
  }
  return { put, get, delete:del };
})();

/* ===========================
   Utility helpers
   =========================== */
function now(){ return Date.now(); }
function mkId(prefix='id'){ return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2,9)}`; }
function safeQuery(sel){ try{return document.querySelector(sel);}catch(e){return null;} }
function el(tag, cls=''){ const e=document.createElement(tag); if(cls) e.className=cls; return e; }
function hashForDemo(plain){ /* demo obfuscation: DO NOT display password anywhere */ return btoa(plain); }

/* ===========================
   Meta load/save/seed
   =========================== */
async function loadMeta(){
  const raw = localStorage.getItem(META_KEY);
  if(!raw) { META = null; return null; }
  try{
    const parsed = JSON.parse(raw);
    // validate minimal structure
    const expected = { users:'object', songs:'object', albums:'object', playlists:'object', followers:'object' };
    if(typeof parsed !== 'object') throw new Error('meta invalid');
    // ensure required keys
    parsed.users = parsed.users || {};
    parsed.songs = parsed.songs || [];
    parsed.albums = parsed.albums || [];
    parsed.playlists = parsed.playlists || [];
    parsed.followers = parsed.followers || {};
    META = parsed;
    return META;
  }catch(e){
    console.error('Failed to parse META', e);
    META = null;
    return null;
  }
}
function saveMeta(){
  if(!META) return;
  // programmatic guard
  localStorage.setItem(META_KEY, JSON.stringify(META));
}
function seedDefaults(){
  // exact structure required
  META = {
    users: {},
    songs: [],
    albums: [],
    playlists: [],
    followers: {}
  };
  // seed owner account if missing
  const owner = 'RankRates';
  if(!META.users[owner]){
    META.users[owner] = {
      username: owner,
      passwordHash: hashForDemo('Rank1250'), // stored hashed/obfuscated for demo
      displayName: 'RankRates',
      bio: 'Owner of RankRates demo',
      avatarId: null,
      verified: true,
      superAdmin: true,
      createdAt: now()
    };
    META.followers[owner] = [];
  }
  saveMeta();
}

/* ===========================
   App Init and Render
   =========================== */
async function initApp(){
  await loadMeta();
  if(!META) seedDefaults();
  // persistent auth restore
  const cu = localStorage.getItem('currentUser');
  if(cu && META.users[cu]){
    // In this demo, we don't re-check password since user stored username only.
    currentUser = cu;
  } else {
    currentUser = null;
    localStorage.removeItem('currentUser');
  }
  setupUIBindings();
  await renderAll();
}

/* ===========================
   Globals
   =========================== */
let currentUser = null;
const audio = new Audio();
audio.crossOrigin = 'anonymous';
let playerState = { playlist: [], index: 0, currentBlobUrl: null };

/* ===========================
   UI Wiring
   =========================== */
function setupUIBindings(){
  document.getElementById('btn-signin').addEventListener('click', openSignInModal);
  document.getElementById('btn-signup').addEventListener('click', openSignUpModal);
  document.getElementById('btn-signout').addEventListener('click', signOut);
  document.getElementById('btn-open-upload').addEventListener('click', ()=>{ if(!currentUser) openSignInModal(); else openUploadModal(); });
  document.getElementById('nav-home').addEventListener('click', ()=>showView('home-view'));
  document.getElementById('nav-artists').addEventListener('click', ()=>showView('artists-view'));
  document.getElementById('nav-search').addEventListener('click', ()=>showView('search-view'));
  document.getElementById('nav-playlists').addEventListener('click', ()=>showView('playlists-view'));
  document.getElementById('search-input').addEventListener('input', (e)=>renderResults(e.target.value));
  document.getElementById('btn-create-playlist').addEventListener('click', ()=>{ if(!currentUser) openSignInModal(); else openCreatePlaylistInline(); });

  // player controls
  document.getElementById('play-pause-btn').addEventListener('click', togglePlayPause);
  document.getElementById('next-btn').addEventListener('click', ()=>playNext());
  document.getElementById('prev-btn').addEventListener('click', ()=>playPrev());
  document.getElementById('player-add-btn').addEventListener('click', ()=>{ if(!currentUser) openSignInModal(); else openAddToPlaylistModal(playerState.playlist[playerState.index]?.id); });

  // progress bar interactions
  initProgressBar();

  // audio events
  audio.addEventListener('ended', ()=>{ playNext(); });
  audio.addEventListener('play', ()=>updatePlayerUIState(true));
  audio.addEventListener('pause', ()=>updatePlayerUIState(false));
}

/* ===========================
   Views
   =========================== */
function showView(viewId){
  document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden'));
  safeQuery(`#${viewId}`)?.classList.remove('hidden');
}

async function renderAll(){
  await loadMeta();
  if(!META) return;
  renderAuthUI();
  renderDailyPicks();
  await renderSongsList();
  renderArtists();
  renderPublicPlaylists();
  renderPlaylistsTab();
  // if profile view currently open, ensure it updates (optional)
}

/* ======= Auth UI ======= */
function renderAuthUI(){
  const signedIn = !!currentUser && META.users[currentUser];
  safeQuery('#signed-in-info').style.display = signedIn ? 'inline-block' : 'none';
  safeQuery('#signed-out-info').style.display = signedIn ? 'none' : 'inline-block';
  if(signedIn){
    const user = META.users[currentUser];
    safeQuery('#nav-display').textContent = user.displayName;
    // load avatar
    if(user.avatarId){
      IDB.get(user.avatarId).then(blob=>{
        if(blob){
          const url = URL.createObjectURL(blob);
          const img = safeQuery('#nav-avatar');
          if(img){
            img.src = url;
            img.onload = ()=> URL.revokeObjectURL(url);
          }
        } else {
          safeQuery('#nav-avatar').src = '';
        }
      }).catch(()=>{});
    } else {
      safeQuery('#nav-avatar').src = '';
    }
  }else{
    safeQuery('#nav-display').textContent = '';
    safeQuery('#nav-avatar').src = '';
  }
}

/* ======= Songs ======= */
async function renderSongsList(){
  const container = safeQuery('#songs-list');
  if(!container) return;
  container.innerHTML = '';
  const songs = META.songs.filter(s=>s.public);
  for(const s of songs){
    const card = renderSongCard(s);
    container.appendChild(card);
  }
}

function renderSongCard(song){
  const card = el('div','song-card');
  const coverImg = el('img');
  coverImg.alt = song.title;
  // placeholder while loading
  coverImg.src = '';
  if(song.coverBlobId){
    IDB.get(song.coverBlobId).then(blob=>{
      if(blob){
        const url = URL.createObjectURL(blob);
        coverImg.src = url;
        // revoke once image loaded (we don't keep it in playerState)
        coverImg.onload = ()=> URL.revokeObjectURL(url);
      } else {
        coverImg.src = '';
      }
    }).catch(()=>{});
  } else {
    coverImg.src = '';
  }
  card.appendChild(coverImg);

  const title = el('div'); title.textContent = song.title;
  const artist = el('button'); artist.textContent = song.artist; artist.className='link';
  artist.addEventListener('click', ()=>renderProfile(song.uploaderUsername));
  card.appendChild(title);
  card.appendChild(artist);

  const actions = el('div');
  const playBtn = el('button'); playBtn.textContent = 'Play';
  playBtn.addEventListener('click', ()=>playSong(song.id, META.songs.filter(x=>x.public)));
  actions.appendChild(playBtn);

  const addBtn = el('button'); addBtn.textContent = 'Add to playlist';
  addBtn.addEventListener('click', ()=>{ if(!currentUser) openSignInModal(); else openAddToPlaylistModal(song.id);});
  actions.appendChild(addBtn);

  card.appendChild(actions);
  return card;
}

/* ======= Daily picks (simple randoms) ======= */
function renderDailyPicks(){
  const container = safeQuery('#daily-list'); if(!container) return;
  container.innerHTML = '';
  const picks = META.songs.slice(0,5);
  for(const p of picks){
    const d = el('div'); d.textContent = p.title + ' — ' + p.artist; d.className='mini';
    d.addEventListener('click', ()=>playSong(p.id, META.songs.filter(x=>x.public)));
    container.appendChild(d);
  }
}

/* ======= Artists ======= */
function renderArtists(){
  const container = safeQuery('#artists-list'); if(!container) return;
  container.innerHTML = '';
  const usernames = Object.keys(META.users);
  usernames.forEach(u=>{
    const user = META.users[u];
    const card = el('div','artist-card');
    const img = el('img');
    img.src = '';
    if(user.avatarId){
      IDB.get(user.avatarId).then(b=>{
        if(b){
          const url = URL.createObjectURL(b);
          img.src = url; img.onload=()=>URL.revokeObjectURL(url);
        }
      }).catch(()=>{});
    }
    card.appendChild(img);
    const nameBtn = el('button'); nameBtn.className='link'; nameBtn.textContent = user.displayName + (user.verified? ' ✅':'');
    nameBtn.addEventListener('click', ()=>renderProfile(u));
    card.appendChild(nameBtn);
    const followBtn = el('button');
    const followers = (META.followers[u] || []).length;
    followBtn.textContent = `Follow (${followers})`;
    followBtn.addEventListener('click', ()=>{ if(!currentUser) openSignInModal(); else toggleFollow(u); });
    card.appendChild(followBtn);
    container.appendChild(card);
  });
}

/* ======= Search ======= */
function renderResults(q=''){
  const r = safeQuery('#search-results'); if(!r) return;
  r.innerHTML = '';
  const ql = q.trim().toLowerCase();
  const songs = META.songs.filter(s=> s.public && (!ql || s.title.toLowerCase().includes(ql) || s.artist.toLowerCase().includes(ql) || s.genre?.toLowerCase().includes(ql)));
  songs.forEach(s=> r.appendChild(renderSongCard(s)));
}

/* ======= Playlists Tab ======= */
function renderPlaylistsTab(){
  const container = safeQuery('#your-playlists-list'); if(!container) return;
  container.innerHTML = '';
  const list = META.playlists.filter(pl=>{
    if(!currentUser) return pl.privacy === 'public';
    return pl.ownerUsername === currentUser || pl.privacy === 'public' || (pl.privacy === 'shared' && pl.sharedWithUsernames.includes(currentUser));
  });
  list.forEach(pl=>{
    const card = el('div','playlist-card');
    const img = el('img'); img.src='';
    if(pl.coverBlobId){
      IDB.get(pl.coverBlobId).then(b=>{ if(b){ const url=URL.createObjectURL(b); img.src=url; img.onload=()=>URL.revokeObjectURL(url); }});
    }
    card.appendChild(img);
    const title = el('div'); title.textContent = pl.name;
    card.appendChild(title);
    const meta = el('div'); meta.textContent = `Owner: ${pl.ownerUsername} • ${pl.songIds.length} songs • ${pl.privacy}`;
    card.appendChild(meta);
    const openBtn = el('button'); openBtn.textContent = 'Open';
    openBtn.addEventListener('click', ()=>renderPlaylistEditor(pl.id));
    card.appendChild(openBtn);
    container.appendChild(card);
  });

  // Public playlists list (right-col)
  renderPublicPlaylists();
}

function renderPublicPlaylists(){
  const container = safeQuery('#public-playlists-list'); if(!container) return;
  container.innerHTML = '';
  const publicPl = META.playlists.filter(p=>p.privacy==='public');
  publicPl.forEach(pl=>{
    const d = el('div'); d.textContent = `${pl.name} — ${pl.songIds.length} songs`; d.className='mini';
    d.addEventListener('click', ()=>renderPlaylistEditor(pl.id));
    container.appendChild(d);
  });
}

/* Playlist editor */
function renderPlaylistEditor(playlistId){
  const pl = META.playlists.find(p=>p.id===playlistId); if(!pl) return;
  // privacy guard
  if(pl.privacy==='private' && pl.ownerUsername!==currentUser){ alert('Private playlist'); return; }
  const container = safeQuery('#center-col');
  const view = safeQuery('#playlists-view');
  // show a full page view
  const editor = el('div'); editor.className='card';
  const title = el('h3'); title.textContent = pl.name; editor.appendChild(title);
  const meta = el('div'); meta.textContent = `Owner: ${pl.ownerUsername} • ${pl.privacy}`; editor.appendChild(meta);

  const list = el('div'); pl.songIds.forEach(sid=>{
    const s = META.songs.find(x=>x.id===sid);
    if(!s) return;
    const row = el('div'); row.textContent = s.title + ' — ' + s.artist;
    const rem = el('button'); rem.textContent = 'Remove';
    rem.addEventListener('click', ()=>{ pl.songIds = pl.songIds.filter(x=>x!==sid); saveMeta(); renderAll(); renderPlaylistEditor(pl.id); });
    const play = el('button'); play.textContent='Play'; play.addEventListener('click', ()=>playSong(s.id, pl.songIds.map(id=>META.songs.find(x=>x.id===id)).filter(Boolean)));
    row.appendChild(play); row.appendChild(rem);
    list.appendChild(row);
  });
  editor.appendChild(list);

  // reorder: simple move up/down
  const rm = el('div'); rm.textContent='Reorder:';
  pl.songIds.forEach((sid, idx)=>{
    const s = META.songs.find(x=>x.id===sid);
    if(!s) return;
    const r = el('div');
    r.textContent = `${idx+1}. ${s.title}`;
    const up = el('button'); up.textContent='↑'; up.disabled = idx===0;
    up.addEventListener('click', ()=>{ if(idx>0){ const tmp=pl.songIds[idx-1]; pl.songIds[idx-1]=pl.songIds[idx]; pl.songIds[idx]=tmp; saveMeta(); renderPlaylistEditor(pl.id); }});
    const down = el('button'); down.textContent='↓'; down.disabled = idx===pl.songIds.length-1;
    down.addEventListener('click', ()=>{ if(idx<pl.songIds.length-1){ const tmp=pl.songIds[idx+1]; pl.songIds[idx+1]=pl.songIds[idx]; pl.songIds[idx]=tmp; saveMeta(); renderPlaylistEditor(pl.id); }});
    r.appendChild(up); r.appendChild(down);
    rm.appendChild(r);
  });
  editor.appendChild(rm);

  // replace center with editor
  safeQuery('#center-col').querySelectorAll('.card').forEach(n=>n.remove());
  safeQuery('#center-col').appendChild(editor);
}

/* ======= Profiles ======= */
async function renderProfile(username){
  if(!META.users[username]) return alert('Unknown user');
  const user = META.users[username];
  const view = safeQuery('#profile-view'); view.innerHTML = '';
  showView('profile-view');
  const card = el('div','card');
  const avatar = el('img'); avatar.className='artist-avatar';
  if(user.avatarId){
    const b = await IDB.get(user.avatarId);
    if(b){ const url = URL.createObjectURL(b); avatar.src = url; avatar.onload=()=>URL.revokeObjectURL(url); }
  }
  card.appendChild(avatar);
  const name = el('h2'); name.textContent = user.displayName + (user.verified? ' ✅':'');
  card.appendChild(name);
  const bio = el('p'); bio.textContent = user.bio || '';
  card.appendChild(bio);
  const followerCount = (META.followers[username] || []).length;
  const followBtn = el('button'); followBtn.textContent = (currentUser && META.followers[username] && META.followers[username].includes(currentUser)) ? 'Unfollow' : 'Follow';
  followBtn.addEventListener('click', ()=>{ if(!currentUser) openSignInModal(); else toggleFollow(username); });
  card.appendChild(followBtn);
  const followText = el('div'); followText.textContent = `${followerCount} followers`; card.appendChild(followText);

  // Verify button for superAdmin seeded account only
  if(currentUser && META.users[currentUser] && META.users[currentUser].superAdmin && currentUser==='RankRates' && username !== 'RankRates'){
    const vbtn = el('button'); vbtn.textContent = user.verified ? 'Verified' : 'Verify';
    vbtn.disabled = user.verified;
    vbtn.addEventListener('click', ()=>{ META.users[username].verified = true; saveMeta(); renderAll(); renderProfile(username); });
    card.appendChild(vbtn);
  }

  if(currentUser && username === currentUser){
    const editBtn = el('button'); editBtn.textContent = 'Edit Profile';
    editBtn.addEventListener('click', ()=>openEditProfileModal(username));
    card.appendChild(editBtn);
    const signoutBtn = el('button'); signoutBtn.textContent = 'Sign out';
    signoutBtn.addEventListener('click', signOut);
    card.appendChild(signoutBtn);
  }

  // public songs
  const userSongs = META.songs.filter(s=> s.uploaderUsername===username && s.public);
  const songsList = el('div');
  userSongs.forEach(s=>{ const row = el('div'); row.textContent = `${s.title} — ${s.artist}`; const play = el('button'); play.textContent='Play'; play.addEventListener('click', ()=>playSong(s.id, userSongs)); row.appendChild(play); songsList.appendChild(row); });
  card.appendChild(songsList);

  view.appendChild(card);
}

/* ======= Follow logic ======= */
function toggleFollow(targetUsername){
  if(!currentUser) return;
  META.followers[targetUsername] = META.followers[targetUsername] || [];
  const arr = META.followers[targetUsername];
  if(arr.includes(currentUser)){
    META.followers[targetUsername] = arr.filter(x=>x!==currentUser);
  } else {
    arr.push(currentUser);
  }
  saveMeta();
  renderAll();
}

/* ======= Sign In / Sign Up / Edit Profile Modals ======= */
function openSignInModal(){
  const root = safeQuery('#modal-root'); root.innerHTML = '';
  const modal = el('div'); modal.className='modal';
  const card = el('div','card');
  const title = el('h3'); title.textContent='Sign In'; card.appendChild(title);
  const userInp = el('input'); userInp.placeholder='Username'; card.appendChild(userInp);
  const passInp = el('input'); passInp.placeholder='Password'; passInp.type='password'; card.appendChild(passInp);
  const submit = el('button'); submit.textContent='Sign In';
  submit.addEventListener('click', ()=>{
    const u = userInp.value.trim(); const p = passInp.value;
    if(!u || !p) return alert('Enter credentials');
    if(!META.users[u]) return alert('Unknown user');
    const ok = META.users[u].passwordHash === hashForDemo(p);
    if(!ok) return alert('Bad password');
    currentUser = u;
    localStorage.setItem('currentUser', u);
    saveMeta();
    root.innerHTML = '';
    renderAll();
  });
  card.appendChild(submit);
  const cancel = el('button'); cancel.textContent='Cancel'; cancel.addEventListener('click', ()=>root.innerHTML='');
  card.appendChild(cancel);
  modal.appendChild(card); root.appendChild(modal);
}

function openSignUpModal(){
  const root = safeQuery('#modal-root'); root.innerHTML = '';
  const modal = el('div'); modal.className='modal';
  const card = el('div','card');
  const title = el('h3'); title.textContent='Sign Up'; card.appendChild(title);
  const userInp = el('input'); userInp.placeholder='Username (no spaces)'; card.appendChild(userInp);
  const displayInp = el('input'); displayInp.placeholder='Display name'; card.appendChild(displayInp);
  const passInp = el('input'); passInp.placeholder='Password'; passInp.type='password'; card.appendChild(passInp);
  const avatarInp = el('input'); avatarInp.type='file'; avatarInp.accept='image/*'; card.appendChild(avatarInp);
  const bioInp = el('textarea'); bioInp.placeholder='Bio'; card.appendChild(bioInp);
  const submit = el('button'); submit.textContent='Create Account';
  submit.addEventListener('click', async ()=>{
    const u = userInp.value.trim(); const p = passInp.value; const d = displayInp.value.trim() || u;
    if(!u || !p) return alert('username and password required');
    if(META.users[u]) return alert('username exists');
    const userObj = {
      username: u,
      passwordHash: hashForDemo(p),
      displayName: d,
      bio: bioInp.value || '',
      avatarId: null,
      verified: false,
      superAdmin: false,
      createdAt: now()
    };
    // avatar
    if(avatarInp.files && avatarInp.files[0]){
      const file = avatarInp.files[0];
      // store in IDB
      const blobId = mkId('blob_avatar');
      try{
        await IDB.put(blobId, file);
        // unit-check: re-read after save
        const check = await IDB.get(blobId);
        if(!check) throw new Error('Failed to verify avatar blob in IDB');
        userObj.avatarId = blobId;
      }catch(e){ console.error(e); alert('Failed to save avatar'); }
    }
    META.users[u] = userObj;
    META.followers[u] = META.followers[u]||[];
    saveMeta();
    currentUser = u; localStorage.setItem('currentUser', u);
    root.innerHTML='';
    renderAll();
  });
  card.appendChild(submit);
  const cancel = el('button'); cancel.textContent='Cancel'; cancel.addEventListener('click', ()=>root.innerHTML='');
  card.appendChild(cancel);
  modal.appendChild(card); root.appendChild(modal);
}

function openEditProfileModal(username){
  if(!currentUser || currentUser!==username) return;
  const user = META.users[username];
  const root = safeQuery('#modal-root'); root.innerHTML='';
  const modal = el('div'); modal.className='modal';
  const card = el('div','card');
  card.appendChild(el('h3')).textContent='Edit Profile';
  const displayInp = el('input'); displayInp.value = user.displayName; card.appendChild(displayInp);
  const bioInp = el('textarea'); bioInp.value = user.bio || ''; card.appendChild(bioInp);
  const avatarInp = el('input'); avatarInp.type='file'; avatarInp.accept='image/*'; card.appendChild(avatarInp);
  const save = el('button'); save.textContent='Save';
  save.addEventListener('click', async ()=>{
    user.displayName = displayInp.value || user.username;
    user.bio = bioInp.value || '';
    if(avatarInp.files && avatarInp.files[0]){
      const file = avatarInp.files[0];
      const blobId = mkId('blob_avatar');
      try{
        await IDB.put(blobId, file);
        const check = await IDB.get(blobId);
        if(!check) throw new Error('avatar save failed');
        user.avatarId = blobId;
      }catch(e){ console.error(e); alert('Failed to save avatar'); }
    }
    META.users[username] = user;
    saveMeta();
    root.innerHTML='';
    renderAll();
    renderProfile(username);
  });
  card.appendChild(save);
  const cancel = el('button'); cancel.textContent='Cancel'; cancel.addEventListener('click', ()=>root.innerHTML='');
  card.appendChild(cancel);
  modal.appendChild(card); root.appendChild(modal);
}

/* ======= Uploads ======= */
function openUploadModal(){
  const root = safeQuery('#modal-root'); root.innerHTML='';
  const modal = el('div'); modal.className='modal';
  const card = el('div','card');
  card.appendChild(el('h3')).textContent='Upload Song';
  const titleInp = el('input'); titleInp.placeholder='Title'; card.appendChild(titleInp);
  const artistInp = el('input'); artistInp.placeholder='Artist'; card.appendChild(artistInp);
  const genreInp = el('input'); genreInp.placeholder='Genre'; card.appendChild(genreInp);
  const coverInp = el('input'); coverInp.type='file'; coverInp.accept='image/*'; card.appendChild(coverInp);
  const audioInp = el('input'); audioInp.type='file'; audioInp.accept='audio/*'; card.appendChild(audioInp);
  const publicChk = el('label'); const cb = el('input'); cb.type='checkbox'; cb.checked=true; publicChk.appendChild(cb); publicChk.appendChild(document.createTextNode(' Public (visible in this browser)')); card.appendChild(publicChk);
  const submit = el('button'); submit.textContent='Upload';
  submit.addEventListener('click', async ()=>{
    if(!currentUser) return alert('Sign in first');
    const title = titleInp.value.trim(); const artist = artistInp.value.trim() || currentUser;
    if(!title || !audioInp.files[0]) return alert('Provide title and audio file');
    // validate cover dimensions if provided
    let coverBlobId = null;
    if(coverInp.files[0]){
      try{
        const img = await fileToImage(coverInp.files[0]);
        if(img.naturalWidth < 200 || img.naturalHeight < 200) return alert('Cover too small (min 200x200)');
        coverBlobId = mkId('blob_cover');
        await IDB.put(coverBlobId, coverInp.files[0]);
        const check = await IDB.get(coverBlobId);
        if(!check) throw new Error('cover verification failed');
      }catch(e){ return alert('Cover validation failed: '+e.message); }
    }
    // save audio blob
    const musicBlobId = mkId('blob_audio');
    try{
      await IDB.put(musicBlobId, audioInp.files[0]);
      const check = await IDB.get(musicBlobId);
      if(!check) throw new Error('audio verification failed');
    }catch(e){ return alert('Audio save error: '+e.message); }

    // create song meta
    const song = {
      id: mkId('song'),
      title,
      artist,
      uploaderUsername: currentUser,
      musicBlobId,
      coverBlobId,
      genre: genreInp.value.trim() || '',
      albumId: null,
      explicit: false,
      language: '',
      createdAt: now(),
      plays: 0,
      public: !!cb.checked
    };
    META.songs.push(song);
    saveMeta();
    root.innerHTML='';
    await renderAll();
  });
  card.appendChild(submit);
  const cancel = el('button'); cancel.textContent='Cancel'; cancel.addEventListener('click', ()=>root.innerHTML='');
  card.appendChild(cancel);
  modal.appendChild(card); root.appendChild(modal);
}

/* helper to create an Image element from a File */
function fileToImage(file){
  return new Promise((res, rej)=>{
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = ()=>{ URL.revokeObjectURL(url); res(img); };
    img.onerror = (e)=>{ URL.revokeObjectURL(url); rej(e); };
    img.src = url;
  });
}

/* ======= Play logic ======= */
async function playSong(songId, contextArray){
  await loadMeta();
  const song = META.songs.find(s=>s.id===songId);
  if(!song) return alert('Song not found');
  // build playlist context
  let ctx = [];
  if(Array.isArray(contextArray) && contextArray.length){
    ctx = contextArray.map(x=> typeof x === 'string' ? META.songs.find(s=>s.id===x) : x).filter(Boolean);
  } else {
    ctx = META.songs.filter(s=>s.public);
  }
  const index = ctx.findIndex(s=>s.id===song.id);
  playerState.playlist = ctx;
  playerState.index = Math.max(0,index);
  // load blob
  let blob = null;
  try{
    blob = await IDB.get(song.musicBlobId);
  }catch(e){ console.error(e); }
  if(!blob){
    alert('Audio blob missing');
    updatePlayerUIInfo({title:song.title, artist:song.artist, cover:null});
    return;
  }
  // revoke old
  if(playerState.currentBlobUrl){
    try{ URL.revokeObjectURL(playerState.currentBlobUrl);}catch(e){}
    playerState.currentBlobUrl = null;
  }
  const url = URL.createObjectURL(blob);
  playerState.currentBlobUrl = url;
  audio.src = url;
  try{ await audio.play(); }catch(e){ console.warn('autoplay blocked', e); }
  // increment plays
  song.plays = (song.plays||0) + 1;
  saveMeta();
  // update UI
  let coverBlob = null;
  if(song.coverBlobId) coverBlob = await IDB.get(song.coverBlobId);
  const coverUrl = coverBlob ? URL.createObjectURL(coverBlob) : null;
  updatePlayerUIInfo({title: song.title, artist: song.artist, cover: coverUrl});
  if(coverUrl){ const img = safeQuery('#player-cover-img'); if(img){ img.onload = ()=> URL.revokeObjectURL(coverUrl); } }
}

function updatePlayerUIInfo({title, artist, cover}){
  safeQuery('#player-title').textContent = title || '—';
  safeQuery('#player-artist').textContent = artist || '—';
  const img = safeQuery('#player-cover-img');
  if(cover){
    img.src = cover;
  } else {
    img.src = '';
  }
}

function updatePlayerUIState(isPlaying){
  safeQuery('#play-pause-btn').textContent = isPlaying ? 'Pause' : 'Play';
}

/* Play next/prev */
function playNext(){
  if(!playerState.playlist || playerState.playlist.length===0) return;
  playerState.index = (playerState.index + 1) % playerState.playlist.length;
  const s = playerState.playlist[playerState.index];
  if(s) playSong(s.id, playerState.playlist);
}
function playPrev(){
  if(!playerState.playlist || playerState.playlist.length===0) return;
  playerState.index = (playerState.index - 1 + playerState.playlist.length) % playerState.playlist.length;
  const s = playerState.playlist[playerState.index];
  if(s) playSong(s.id, playerState.playlist);
}
function togglePlayPause(){ if(audio.paused) audio.play().catch(()=>{}); else audio.pause(); }

/* ======= Progress bar implementation (requestAnimationFrame) ======= */
function initProgressBar(){
  const bar = safeQuery('#progress-bar'); const fill = safeQuery('#progress-fill'); const handle = safeQuery('#progress-handle'); const elapsed = safeQuery('#elapsed'); const duration = safeQuery('#duration');
  if(!bar) return;
  let dragging = false;
  function update(){
    if(!audio.duration || isNaN(audio.duration)){ fill.style.width='0%'; handle.style.left='0%'; elapsed.textContent='0:00'; duration.textContent='0:00'; return; }
    const pct = (audio.currentTime / audio.duration) * 100;
    fill.style.width = pct + '%';
    handle.style.left = pct + '%';
    elapsed.textContent = formatTime(audio.currentTime);
    duration.textContent = formatTime(audio.duration);
  }
  function raf(){
    update();
    requestAnimationFrame(raf);
  }
  raf();

  function seekFromEvent(e){
    const rect = bar.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    let pct = x / rect.width;
    pct = Math.max(0, Math.min(1, pct));
    audio.currentTime = (audio.duration || 0) * pct;
  }
  bar.addEventListener('click', (e)=>seekFromEvent(e));
  bar.addEventListener('touchstart', (e)=>{ dragging=true; seekFromEvent(e); });
  bar.addEventListener('touchmove', (e)=>{ if(dragging){ seekFromEvent(e); } });
  bar.addEventListener('touchend', ()=>dragging=false);
}
function formatTime(sec){
  if(!sec || isNaN(sec)) return '0:00';
  sec = Math.floor(sec);
  const m = Math.floor(sec/60); const s = sec%60; return `${m}:${s.toString().padStart(2,'0')}`;
}

/* ======= Add to playlist modal & create playlist inline ======= */
function openAddToPlaylistModal(songId){
  const root = safeQuery('#modal-root'); root.innerHTML='';
  const modal = el('div'); modal.className='modal';
  const card = el('div','card');
  card.appendChild(el('h3')).textContent='Add to playlist';
  // list of playlists owned by currentUser
  const myPl = META.playlists.filter(p=>p.ownerUsername===currentUser);
  myPl.forEach(pl=>{
    const row = el('div');
    row.textContent = pl.name;
    const add = el('button'); add.textContent='Add';
    add.addEventListener('click', ()=>{ addSongToPlaylist(songId, pl.id); root.innerHTML=''; });
    row.appendChild(add);
    card.appendChild(row);
  });
  const createLabel = el('div'); createLabel.textContent='Or create new playlist:'; card.appendChild(createLabel);
  const nameInp = el('input'); nameInp.placeholder='Playlist name'; card.appendChild(nameInp);
  const createBtn = el('button'); createBtn.textContent='Create & Add';
  createBtn.addEventListener('click', ()=>{ const name = nameInp.value.trim() || 'New Playlist'; const pl = createPlaylist(name, 'private'); pl.songIds.push(songId); saveMeta(); root.innerHTML=''; renderAll(); });
  card.appendChild(createBtn);
  const cancel = el('button'); cancel.textContent='Cancel'; cancel.addEventListener('click', ()=>root.innerHTML='');
  card.appendChild(cancel);
  modal.appendChild(card); root.appendChild(modal);
}

function createPlaylist(name, privacy='private'){
  const pl = {
    id: mkId('pl'),
    name,
    ownerUsername: currentUser,
    songIds: [],
    privacy: privacy,
    sharedWithUsernames: [],
    coverBlobId: null,
    createdAt: now()
  };
  META.playlists.push(pl);
  saveMeta();
  renderAll();
  return pl;
}

function addSongToPlaylist(songId, playlistId){
  const pl = META.playlists.find(p=>p.id===playlistId);
  if(!pl) return alert('Playlist not found');
  if(pl.ownerUsername !== currentUser) return alert('Cannot edit playlist you do not own');
  if(!pl.songIds.includes(songId)) pl.songIds.push(songId);
  saveMeta();
  renderAll();
}

/* Inline create playlist from UI button */
function openCreatePlaylistInline(){
  const name = prompt('Playlist name','My Playlist');
  if(!name) return;
  createPlaylist(name,'private');
}

/* ======= Sign out ======= */
function signOut(){
  localStorage.removeItem('currentUser');
  currentUser = null;
  // optionally stop audio
  try{ audio.pause(); if(playerState.currentBlobUrl){ URL.revokeObjectURL(playerState.currentBlobUrl); playerState.currentBlobUrl = null; } }catch(e){}
  renderAll();
}

/* ======= Utility admin functions (exposed for clarity) ======= */
function createInitialOwnerIfMissing(){
  if(!META.users['RankRates']){
    META.users['RankRates'] = {
      username:'RankRates',
      passwordHash: hashForDemo('Rank1250'),
      displayName:'RankRates',
      bio:'Seed owner account',
      avatarId:null,
      verified:true,
      superAdmin:true,
      createdAt: now()
    };
    META.followers['RankRates'] = [];
    saveMeta();
  }
}

/* ===========================
   Start the app
   =========================== */
window.addEventListener('DOMContentLoaded', async ()=>{
  await initApp();
});
