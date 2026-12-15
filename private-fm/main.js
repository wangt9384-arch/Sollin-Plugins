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
  async function listening() {
    const [summary,history] = await Promise.all([
      optional(()=>host.stats.getSummary({limit:5})),
      optional(()=>host.stats.getRecentHistory({limit:5}))
    ])
    const s = summary || {}, blocks=[]
    const rows = a=>Array.isArray(a)?a.filter(Boolean).slice(0,5):[]
    const valid = n=>n!=null && n!=='' && Number.isFinite(+n) && +n>=0
    const stats=[]
    function metric(label,n,unit) {
      if(valid(n)) stats.push({id:'stat'+stats.length,title:n+unit,subtitle:label})
    }
    metric('累计播放',s.totalPlays,' 次')
    if(valid(s.totalListenedMs)) {
      const minutes=Math.floor(s.totalListenedMs/60000)
      stats.push({id:'time',title:minutes>=60?Math.floor(minutes/60)+'小时'+minutes%60+'分':minutes?minutes+'分钟':Math.floor(s.totalListenedMs/1000)+'秒',subtitle:'听歌时长'})
    }
    metric('听过歌曲',s.uniqueTracks,' 首')
    metric('本地播放',s.localPlays,' 次')
    metric('在线播放',s.onlinePlays,' 次')
    if(s.totalPlays>0 && s.peakHour<24) metric('最常听歌',s.peakHour,':00')
    if(stats.length) blocks.push({id:'overview',type:'kv_stats',title:'我的听歌概览 · 全部播放',items:stats})
    function songs(id,title,list) {
      const items=rows(list).map((row,i)=>{
        const t=row.track||row
        const name=t.title||t.trackTitle||t.name||t.trackName
        if(!name) return null
        const count=row.plays??row.playCount
        const item={id:id+i,title:name,subtitle:t.artist||t.artistName||'',coverUrl:t.coverUrl||t.coverUri||''}
        if(id==='top') item.presentation={rank:i+1,trailingValue:valid(count)?count+' 次':''}
        return item
      }).filter(Boolean)
      if(items.length) blocks.push({id,title,type:id==='top'?'ranked_list':'media_list',items})
    }
    songs('recent','最近播放',history)
    songs('top','最常听的歌',rows(s.topTracks).length?s.topTracks:await optional(()=>host.stats.getTopTracks({limit:5})))
    function chart(id,title,list) {
      const max=Math.max(0,...list.map(x=>x[1]))
      if(!max) return
      blocks.push({id,title,type:'bar_chart',items:list.map(([name,value],i)=>({
        id:id+i,title:name,payload:{value,ratio:value/max},
        presentation:{trailingValue:value+' 次',accentHex:value===max?'#D76547':'#388E89'}
      }))})
    }
    chart('artists','常听歌手',rows(s.topArtists).filter(a=>a.artist&&valid(a.plays)).map(a=>[a.artist,+a.plays]))
    const hours=s.hourlyPlays
    if(Array.isArray(hours)&&hours.length===24&&hours.every(valid))
      chart('hours','听歌时段 · 播放次数',['00–04','04–08','08–12','12–16','16–20','20–24'].map((label,i)=>
        [label,hours.slice(i*4,i*4+4).reduce((a,b)=>a+Number(b),0)]))
    if(!blocks.length || (blocks.length===1 && !+s.totalPlays))
      blocks.push({id:'empty',type:'empty_state',subtitle:s.totalPlays===0?'还没有播放记录，听几首后再刷新。':'暂无完整统计，请检查听歌统计权限。'})
    return blocks
  }
  async function page() {
    const s = read()
    return {id:'fm',title:'私人 FM',blocks:[
      {type:'action_group',id:'radio',title:'选择电台 · 每批最多 12 首',columns:3,
       actions:Object.keys(modes).map(id=>({id,label:modes[id]}))},
      {type:'action_group',id:'prefs',title:'播放页更多菜单可反馈 · 偏爱 '+(s.likes||[]).length+' 首 · 屏蔽 '+(s.blocked||[]).length+' 首',
       columns:3,actions:[{id:'again',label:'换一批'},{id:'refresh',label:'刷新统计'},{id:'restore',label:'恢复屏蔽'}]},
      ...await listening()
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
        if (id==='refresh') return {page:await page()}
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

