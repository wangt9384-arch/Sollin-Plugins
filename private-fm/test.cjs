const assert=require('node:assert/strict')
let tracks=Array.from({length:525},(_,i)=>({id:String(i),title:'曲'+i,artist:'歌手'+i%7,sourceId:'demo',pluginExtra:{i}}))
const db={}
global.host={storage:{kvGet:k=>db[k],kvSet:(k,v)=>!!(db[k]=v)},
 library:{queryTracks:async({favoriteOnly,limit,offset})=>(favoriteOnly?tracks.slice(0,20):tracks).slice(offset,offset+limit)},
 stats:{getTopTracks:async()=>tracks.slice(0,5),getRecentHistory:async()=>[],getForgottenFavorites:async()=>tracks.slice(10,20)}}
require('./main.js')
const act=(actionId,payload)=>sollinPlugin.invokeAction({actionId,payload})
;(async()=>{
 assert.equal((await sollinPlugin.getLibraryPage()).blocks.length,2)
 const a=await act('mix'), b=await act('more',a.queueContinuation.payload)
 assert.equal(new Set([...a.playTracks,...b.playTracks].map(t=>t.id)).size,24)
 assert.ok(a.playTracks.every(t=>tracks[t.pluginExtra.i]===t))
 await act('old')
 assert.equal(await act('more',a.queueContinuation.payload),null)
 tracks=tracks.slice(0,2)
 delete host.stats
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
