# GitHub Pages 四端演示

[在线入口](https://bettersaquha.github.io/Cashmere_AI/) 使用本仓库 gh-pages 分支的根目录。main 保存源码，修改源码后需要重新构建和发布。只发布 dist 目录内的静态文件。

在完成仓库的本机环境初始化后，从仓库根目录执行以下命令。需要本地 PostgreSQL 正在运行、具备创建临时测试库的权限，并能通过 Node.js 加载 xml-js。

```powershell
# 仅当尚未安装 xml-js 时
npm.cmd install --prefix deploy/pages --no-save --package-lock=false xml-js@1.6.11
$env:NODE_PATH = (Resolve-Path deploy/pages/node_modules).Path

# 如需更新已有发布分支，请在首次构建前将它克隆到空的 deploy/pages/dist
git clone --single-branch --branch gh-pages https://github.com/bettersaquha/Cashmere_AI.git deploy/pages/dist

.\.venv\Scripts\python.exe deploy/pages/fixtures.py
npm.cmd --prefix web run build -- --mode pages --base ./ --outDir ../deploy/pages/dist/web --emptyOutDir
npm.cmd --prefix hall run build -- --mode pages --base ./ --outDir ../deploy/pages/dist/hall --emptyOutDir
node tools/preview.cjs --pages
.\.venv\Scripts\python.exe -m http.server 8090 --bind 127.0.0.1 --directory deploy/pages/dist
```

只在上一步成功后继续。打开 [本机预览](http://127.0.0.1:8090/)，检查四个入口、六个岗位、G-0286 报告和地图资源。停止预览后在 deploy/pages/dist 里检查 git status 和 diff，确认该目录是独立的 gh-pages 分支且只有演示文件，再提交并推送该分支。GitHub Pages 将自动构建。请勿将仓库根目录或本机 API 暴露到公网。

fixtures.py 每次使用独立随机命名的 Django 测试数据库，通过项目种子代码创建模拟岗位、批次、质检、销售与回访。生成静态 JSON 后即销毁测试库。请勿用本机联调接口响应替换这些文件。网页模式在编译时选用只读快照，生产试填只保留在页面内，消费者回访使用独立的浏览器存储。
