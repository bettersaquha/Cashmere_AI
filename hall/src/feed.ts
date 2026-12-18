import {onMounted,onBeforeUnmount,shallowRef,ref} from 'vue'
import {action,isSnapshot,history,type Snapshot,type Sample} from './dashboard'

const api='/api/v1/dashboard/'
export function useDashboard() {
  const latest=shallowRef<Snapshot>()
  const samples=shallowRef<Sample[]>([])
  const status=ref<'loading'|'live'|'retry'>('loading')
  let controller:AbortController|undefined
  let retry:number,watchdog:number

  function update(s:Snapshot) {
    const prev=latest.value
    samples.value=history(samples.value,s,prev)
    latest.value=s
  }

  function stop(){
    controller?.abort()
    window.clearTimeout(retry)
    window.clearTimeout(watchdog)
  }

  function reconnect() {
    stop()
    status.value='retry'
    retry=window.setTimeout(connect,2000)
  }
  function monitor() {
    window.clearTimeout(watchdog)
    watchdog=window.setTimeout(reconnect,8000)
  }
  async function connect(){
    stop()
    if(document.hidden) return
    controller=new AbortController()
    const {signal}=controller
    if(import.meta.env.MODE==='pages'){
      if(latest.value)return
      try {
        const response=await fetch('../snapshot.json',{signal})
        const data=await response.json()
        if(!response.ok||!isSnapshot(data))throw Error('演示快照不完整')
        update(data)
        status.value='live'
      }catch{if(!signal.aborted)reconnect()}
      return
    }
    monitor()
    try {
      const res=await fetch(api+'snapshot',{signal,cache:'no-store'})
      if(!res.ok) throw Error('快照不可用')
      const data=await res.json()
      if(signal.aborted) return
      if(!isSnapshot(data)) throw Error('快照不完整')
      if(latest.value && action(latest.value,data)==='ignore' && (data.round!==latest.value.round||data.seq!==latest.value.seq))return reconnect()
      update(data)
      const source=new EventSource(api+'stream')
      signal.addEventListener('abort',()=>source.close(),{once:true})
      source.onerror=()=>{if(!signal.aborted) reconnect()}
      source.onmessage=e=>{
        if(signal.aborted) return
        try {
          const next=JSON.parse(e.data)
          if(!isSnapshot(next)) return reconnect()
          monitor()
          const mode=action(latest.value!,next)
          if(mode==='reload') return void connect()
          if(mode==='replace') update(next)
          status.value='live'
        } catch {reconnect()}
      }
    } catch {
      if(!signal.aborted) reconnect()
    }
  }
  onMounted(()=>{
    document.addEventListener('visibilitychange',connect)
    void connect()
  })
  onBeforeUnmount(()=>{
    document.removeEventListener('visibilitychange',connect)
    stop()
  })
  return {latest,samples,status}
}
