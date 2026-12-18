// SPDX-License-Identifier: LicenseRef-Summer-Platform-Restriction-1.1
// Copyright (c) 2026 宋夏天Dazzle
// 作者全平台ID：宋夏天Dazzle；公众号：送你整个夏天
// Original source: https://github.com/songsummer920-dazzle/three-scope-map-skill

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const http = {
  host:'127.0.0.1', port:5174, strictPort:true,
  proxy:{'/api':{target:'http://127.0.0.1:8765',changeOrigin:true}}
}
export default defineConfig({
  plugins: [vue()],
  server:http,preview:http,
  build:{rollupOptions:{output:{manualChunks(id){
    if(id.includes('/node_modules/three/'))return 'three'
    if(id.includes('/node_modules/zrender/'))return 'zrender'
  }}}}
})
