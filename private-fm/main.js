(() => {
  const key = t => JSON.stringify([t.sourceId || '', String(t.id ?? t.trackId)])
  const artist = t => String(t.artist || '').trim().toLowerCase()
  const modes = {mix:'猜你喜欢', old:'旧歌重温', new:'探索曲库'}
  function read() {
    try { return JSON.parse(host.storage.kvGet('fm1')) || {} } catch (_) { return {} }
  }
  function save(state) {
    if (host.storage.kvSet('fm1', JSON.stringify(state)) === false)
      throw Error('无法保存私人 FM 偏好')
  }
  async function query(favoriteOnly) {
    const map = new Map()
    for (let offset=0; offset<5000;) {
      const rows = await host.library.queryTracks({favoriteOnly, limit:Math.min(500,5000-offset), offset})
      const before = map.size
      for (const t of rows) if (t && t.id != null && t.title) map.set(key(t), t)
      if (!rows.length || map.size === before) break
      offset += rows.length
    }
    return map
  }
  async function optional(fn) {
    try { return await fn() } catch (_) { return [] }
  }
  const ids = rows => new Set(rows.map(r => key(r.track || r)))
  async function batch(mode, session) {
    const all = await query(false)
    const fav = new Map(await optional(() => query(true)))
    for (const [k,t] of fav) if (!all.has(k)) all.set(k,t)
    if (!all.size) return {toast:'曲库为空，请先添加歌曲或收藏'}
    const forgotten = ids(await optional(() => host.stats.getForgottenFavorites({minDaysAgo:14,limit:200})))
    const recent = ids(await optional(() => host.stats.getRecentHistory({limit:40})))
    const top = ids(await optional(() => host.stats.getTopTracks({limit:80})))
    const state = read()
    if (session && session !== state.session) return null
    const likes = new Set(state.likes), blocked = new Set(state.blocked)
    const singers = new Set([...all].filter(([k])=>likes.has(k)||top.has(k)).map(([,t])=>artist(t)).filter(Boolean))
    const pool = []
    for (const [k,t] of all) {
      if (blocked.has(k)) continue
      const familiar = fav.has(k) || top.has(k) || likes.has(k)
      let weight = 1 + (likes.has(k)?5:0) + (singers.has(artist(t))?1:0)
      if (mode === 'old') weight += forgotten.has(k)?20:familiar?4:0
      else if (mode === 'new') weight += familiar?0:9
      else weight += (familiar?3:0) + (forgotten.has(k)?2:0)
      if (recent.has(k)) weight *= 0.15
      pool.push({k,t,score:-Math.log(1-Math.random())/weight})
    }
    if (!pool.length) return {toast:'可选歌曲均已屏蔽，可在私人 FM 恢复推荐'}
    // Reserve unseen songs for the next batch even in a small library.
    const history = state.history || []
    const last = new Map(history.map((k,i)=>[k,i]))
    if (pool.every(x=>last.has(x.k)) && pool.length<=12) last.clear()
    pool.sort((a,b)=>(last.get(a.k)??-1)-(last.get(b.k)??-1)||a.score-b.score)
    const count = Math.min(12, pool.length, pool.filter(x=>!last.has(x.k)).length || pool.length)
    const playTracks = []
    let previous = state.artist
    for (let i=0;i<count;i++) {
      const unseen = !last.has(pool[0].k)
      const j = pool.findIndex(x=>(!unseen||!last.has(x.k)) && x.k!==history.at(-1) && artist(x.t)!==previous)
      const [x] = pool.splice(Math.max(0,j),1)
      playTracks.push(x.t)
      previous = artist(x.t)
      history.push(x.k)
    }
    const sessionId = session || String(Date.now())+'-'+Math.random()
    save({...state,session:sessionId,mode,artist:previous,history:history.slice(-60)})
    return {playTracks,startIndex:0,queueContinuation:{sessionId,label:'私人 FM · '+modes[mode],nextBatchActionId:'more',payload:{sessionId}}}
  }
  async function page() {
    const s = read()
    return {id:'fm',title:'私人 FM',blocks:[
      {type:'action_group',id:'radio',title:'选择电台 · 每批最多 12 首',columns:3,
       actions:Object.keys(modes).map(id=>({id,label:modes[id]}))},
      {type:'action_group',id:'prefs',title:'播放页更多菜单可反馈 · 偏爱 '+(s.likes||[]).length+' 首 · 屏蔽 '+(s.blocked||[]).length+' 首',
       columns:2,actions:[{id:'again',label:'换一批'},{id:'restore',label:'恢复全部屏蔽曲目'}]}
    ]}
  }
  globalThis.sollinPlugin = {
    getLibraryPage:page,
    async getTrackActions({track}) {
      const s=read(), k=key(track)
      return [{actionId:'prefer',title:(s.likes||[]).includes(k)?'私人 FM · 取消偏爱':'私人 FM · 多听这首',payload:{k}},
              {actionId:'hide',title:(s.blocked||[]).includes(k)?'私人 FM · 恢复推荐':'私人 FM · 不再推荐',payload:{k}}]
    },
    async invokeAction({actionId:id,payload={},sessionId}) {
      try {
        const s=read()
        if (Object.keys(modes).includes(id)) return await batch(id)
        if (id==='again') return await batch(s.mode||'mix')
        if (id==='more') {
          const token=payload.sessionId||sessionId
          return token && token===s.session ? await batch(s.mode,token) : null
        }
        if (id==='restore') {
          save({...s,blocked:[]})
          return {page:await page(),toast:'已恢复全部屏蔽曲目'}
        }
        if (id==='prefer'||id==='hide') {
          const k=payload.track?.id!=null?key(payload.track):payload.k
          if (!k) return {toast:'未找到曲目标识'}
          const field=id==='prefer'?'likes':'blocked'
          const remove=(s[field]||[]).includes(k)
          for(const f of ['likes','blocked']) s[f]=(s[f]||[]).filter(x=>x!==k)
          if(!remove) s[field].push(k)
          save(s)
          return {toast:remove?'已取消该偏好':id==='prefer'?'已加入偏爱':'下批起不再推荐'}
        }
        return null
      } catch(e) { return {toast:'私人 FM 暂时不可用，请检查曲库和存储权限'} }
    }
  }
})()

