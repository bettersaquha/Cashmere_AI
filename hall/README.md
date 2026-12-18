# 芯元织造 · 全球溯源看板

仅供本机模拟演示。使用 Node.js 22.18 以上，后端和汇总进程按上级目录文档启动。在 hall 目录执行 npm ci、npm run dev，然后打开 http://127.0.0.1:5174/ 。开发和预览服务器均将 /api 转发给 http://127.0.0.1:8765 。

- npm test 使用 Node 内置测试运行器，覆盖快照、地区排序、地图数据、时间和缺失值。npm run build 执行类型检查并生成 dist。
- 首屏读取 /api/v1/dashboard/snapshot，随后监听 /api/v1/dashboard/stream。数字与热区每 2 秒使用同一份快照。断开、缺号或回到前台时重取快照。统计日按北京时间计算。当天暂无业务时显示本轮最近业务日的日期与完整 24 小时分布，今天有新业务时自动切回今天并绘制到当前小时。小时计数初次由已处理的访问事件恢复，后续按本次已处理事件递增。批次及检验统计由变更触发失效，未变化时复用数据库快照。
- 每次更新用绝对值覆盖。首页「销售分布」仅标注有销量的省区。顶部「扫码热区」展示按市汇总的全国扫码数据。「全球视图」按国家汇总，用数字图钉展示当前指标。点击中国图钉或轮廓可进入中国地图，其余国家只显示提示。点击省区进入当前指标的市级视图，再点地市、区旗县。直辖市和港澳直接进入区级分布。省区直辖县以市级汇总组过渡，组内才列县名。没有下属县级边界的地市只显示自身。
- 支持指针拖动、滚轮、触屏单指拖动与双指缩放，范围为 75% 到 1200%。返回和面包屑恢复该层视角，重置仅作用于当前视图。地图可用地区选择框辅助操作。保留平铺 WebGL 2 材质与侧壁，分层加载本地边界，最多缓存 12 个数据层。缩放与拖动按动画帧更新，空闲时不持续渲染。未完成实际展机持续压测。
- 现有扫码接口的 region 可以传国家代码或 shared/geography.json 中登记的数字区划编码。联调首页提供鄂尔多斯市、鄂托克旗、东胜区和呼和浩特市等选项，H5 也支持查询参数 ?region=150624。模拟地区仅用于演示，不读取设备定位。
- 地图只读取快照 hierarchy 下的对应层，字段见 [接口约定](../docs/api.md)。全国销量按省，扫码按市。市本级记录不分摊给区旗县。仅国家或省级精度的扫码计入 coarse_scans，无法定位的计入 unknown，两者都计入统计日扫码。
- 销售分布、排行和占比均使用数据库中统计日已归属市区、尚未退货的单件。空数据时合计为 0，无地图标记。连线只是视觉效果。确认销售的市区与扫码地区相互独立。
- 汇总进程按轮次读取 PostgreSQL 待处理事件，每轮最多 10,000 条，按实际发生日增量写入 daily_metric，未来事件等到发生时再处理。sale_item 通过轮次与销售时间索引读取当天在售单件，按原始地区编码分组。两类数据统一自下而上汇总。事务提交时一并保存事件状态、计数和 board_snapshot，异常回滚后重试。Django 各进程使用上限 8 个连接的 psycopg 连接池，SSE 读者共享 200 毫秒进程内快照缓存。每个部署只需运行一个 aggregate 进程。
- 统计日收绒与扫码使用演示库快照，质检合格率只计算已判定检验任务。批次图按本轮批次类型计数，排除已退回的收购批。天气使用 [Open-Meteo](https://open-meteo.com/en/docs) 鄂尔多斯固定城市经纬度，每 15 分钟刷新，不访问设备位置。网络失败时显示天气暂缺。
- 国内地形由 [NASA Earth Observatory / GEBCO](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/) 高程栅格和 [Natural Earth 1:10m 河网](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-rivers-lake-centerlines/) 合成。使用三维挤出边界和着色器表现地貌起伏，供可视化演示。离线重建时，将 [高程数据](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/topography/gebco_08_rev_elev_21600x10800.jpg) 保存至 .local/gebco-elev.jpg，将河网 shp 和 dbf 保存至 .local/rivers.shp 和 .local/rivers.dbf。在根目录使用能加载 sharp 的 Node 环境执行 `node hall/scripts/relief.cjs`。发布包已包含生成的 WebGL 纹理，无需联网请求地形。
- 世界边界基于 Natural Earth 10m 国家级 GeoJSON。运行 node scripts/world.mjs 从本地原始文件重新生成简化缓存，过滤南极洲和小于简化精度的外轮廓，并按名称补全法国编码。此图仅用于本地验证，发布前需单独核验边界、地图合规与第三方授权。
- 世界地形使用 NASA Earth Observatory / GEBCO 影像衍生的法线与高程纹理，作者信息见 src/assets/textures/map/world/earth-relief-photographic-source.json。

## 行政边界及更新

[中国行政区划离线数据](https://github.com/xiedajian/china-geojson-offline) 来自 DataV.GeoAtlas，下载 main 分支 ZIP 的 SHA-256 为 BB53CF385BAADCF9BB44DC8925C3045CAA1B70DAB05823B17474B0559196DF9C。台湾省下级边界补自 [waiting7777/taiwan-vue-components](https://github.com/waiting7777/taiwan-vue-components) 的 master 分支，SHA-256 为 4857C7741382BB9A41A73EE7CA7665932282CBD1E777429B1AB2657C626E43BE。MIT 署名见 LICENSES/third-party/taiwan-vue-components-MIT.txt。补充数据保留其 5 位及 8 位来源代码，避免和福建已有的金门、连江重复。其余国内行政编码为 6 位。以 -direct 结尾的代码只用于分组，不接受作为扫码地区。

在仓库根目录执行 `python hall/scripts/atlas.py .local/china-offline.zip .local/tw-map.zip` 可从两个源压缩包生成 shared/geography.json 及 hall/public/atlas/。脚本依赖 Python 标准库和 Node 的中文地区名。运行时无需下载地图。更新后执行 `npm.cmd --prefix hall test` 并重启 API 与汇总服务。边界经过简化，用于本地演示，未核实所有行政调整、公开发布授权或审图要求。

## 模板来源与改动

作者全平台ID：宋夏天Dazzle；公众号：送你整个夏天

Source: https://github.com/songsummer920-dazzle/three-scope-map-skill

SPDX-License-Identifier: LicenseRef-Summer-Platform-Restriction-1.1

本地从 FUI Vue 模板的世界视图分离边界侧壁、世界纹理与分层渲染，复用渐变侧材和硬件预算，改为浅色地形和按当前层级区域索引的热度纹理。上游完整模板严格检查要求球体、国内下钻及飞线等模块，本平铺地图版本不满足该整套模板检查。授权与第三方材料请见 LICENSE、NOTICE、LICENSES/ 和 THIRD_PARTY_NOTICES.md。附带的上游第三方清单涵盖原模板，实际依赖以 package-lock.json 为准。本项目另用 Apache ECharts 和 zrender（Apache-2.0）。
