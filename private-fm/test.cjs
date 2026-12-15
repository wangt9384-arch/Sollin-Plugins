const assert=require('node:assert/strict')
let tracks=Array.from({length:525},(_,i)=>({id:String(i),title:'曲'+i,artist:'歌手'+i%7,sourceId:'demo',pluginExtra:{i}}))
const db={}
global.host={storage:{kvGet:k=>db[k],kvSet:(k,v)=>!!(db[k]=v)},
 library:{queryTracks:async({favoriteOnly,limit,offset})=>(favoriteOnly?tracks.slice(0,20):tracks).slice(offset,offset+limit)},
 stats:{getTopTracks:async()=>tracks.slice(0,5),getRecentHistory:async()=>[],getForgottenFavorites:async()=>tracks.slice(10,20)}}
require('./main.js')
const act=(actionId,payload)=>sollinPlugin.invokeAction({actionId,payload})
;(async()=>{
 const blocks=async()=>Object.fromEntries((await act('refresh')).page.blocks.map(b=>[b.id,b]))
 host.stats.getSummary=async()=>({totalPlays:30,totalListenedMs:3660000,uniqueTracks:15,localPlays:10,onlinePlays:20,peakHour:0,
   hourlyPlays:[20,...Array(22).fill(0),10],topArtists:[{artist:'甲',plays:20}],topTracks:[{track:tracks[2],plays:8}]})
 host.stats.getRecentHistory=async()=>[tracks[1]]
 const view=await blocks()
 assert.equal(view.overview.items[1].title,'1小时1分')
 assert.equal(view.hours.items[5].payload.ratio,0.5)
 assert.equal(view.artists.items[0].title,'甲')
 assert.equal(view.top.items[0].title,'曲2')
 assert.equal(view.recent.items[0].title,'曲1')
 assert.deepEqual(db,{})
 host.stats.getSummary=async()=>({totalPlays:0})
 host.stats.getRecentHistory=host.stats.getTopTracks=async()=>[]
 assert.ok((await blocks()).empty)
 const a=await act('mix'), b=await act('more',a.queueContinuation.payload)
 assert.equal(new Set([...a.playTracks,...b.playTracks].map(t=>t.id)).size,24)
 assert.ok(a.playTracks.every(t=>tracks[t.pluginExtra.i]===t))
 await act('old')
 assert.equal(await act('more',a.queueContinuation.payload),null)
 tracks=tracks.slice(0,2)
 delete host.stats
 assert.ok((await blocks()).radio)
 await act('hide',{track:tracks[0]})
 assert.deepEqual((await act('new')).playTracks,[tracks[1]])
 await act('restore')
 await act('prefer',{track:tracks[0]})
 assert.equal(JSON.parse(db.fm1).likes.length,1)
 assert.ok((await act('again')).playTracks.length)
 tracks=[]
 assert.ok((await act('mix')).toast)
 console.log('PASS')
})()
