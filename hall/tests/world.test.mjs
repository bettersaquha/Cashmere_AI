import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
const path = './src/assets/maps/world-lite.json'
const data = JSON.parse(readFileSync(existsSync(path)?path:'./src/assets/maps/world.json','utf8'))
test('all dashboard regions match exactly one country boundary including France', () => {
  for (const code of ['CN','JP','US','FR','GB','DE','AU']) {
    const regions=data.features.filter(f=>f.properties['ISO3166-1-Alpha-2']===code)
    assert.equal(regions.length,1,code)
  }
})
test('the hall covers populated continents with closed outlines and a small local payload', () => {
  assert.ok(data.features.length>180)
  assert.ok(!data.features.some(f=>f.properties.name==='Antarctica'))
  for(const f of data.features) {
    const polygons = f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates
    for(const p of polygons) for(const ring of p) {
      assert.ok(ring.length>=4)
      assert.deepEqual(ring.at(-1),ring[0])
    }
  }
  assert.ok(readFileSync(path).length<1300000)
})
