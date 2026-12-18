import { defineConfig, type ProxyOptions } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'

// Local operator console only. Never bundle its private key into the browser app.
const api:ProxyOptions = {
  target:'http://127.0.0.1:8765',changeOrigin:true,
  configure(proxy){
    proxy.on('proxyReq',(outgoing,request)=>{
      outgoing.removeHeader('X-Console-Key')
      const role=request.headers['x-demo-role']
      if(!request.headers.authorization && ['admin','quality','reviewer'].includes(String(role))){
        try{
          const key=readFileSync(resolve(__dirname,'../.local/console.key'),'utf8').trim()
          outgoing.setHeader('X-Console-Key',key)
        }catch{ /* A missing operator key leaves manager requests unauthorized. */ }
      }
    })
  }
}
const config = { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': api } }
export default defineConfig({ plugins: [vue({template:{transformAssetUrls:false}})], server: config, preview: config,
  build:{rollupOptions:{output:{manualChunks:{renderer:['zrender']}}}} })
