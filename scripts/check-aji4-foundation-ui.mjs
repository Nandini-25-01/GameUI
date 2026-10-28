import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5174';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({width:1440,height:1000,deviceScaleFactor:1});
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isNavigationRequest() && request.url() === base + '/') {
      const html=readFileSync(new URL('../index.html',import.meta.url),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
      request.respond({status:200,contentType:'text/html',body:html});
    } else if (request.url().startsWith(base+'/') || request.url().startsWith('blob:') || request.url().startsWith('data:')) request.continue();
    else request.abort();
  });
  await page.goto(base+'/',{waitUntil:'domcontentloaded'});
  await page.addStyleTag({url:base+'/node_modules/cesium/Build/Cesium/Widgets/widgets.css'});
  await page.evaluate(()=>{window.CESIUM_BASE_URL='/cesium/';});
  await page.addScriptTag({url:base+'/cesium/Cesium.js'});
  const result=await page.evaluate(async()=>{
    const {DAMS_DATA}=await import('/src/dam.js');
    const {DamSimulation}=await import('/src/simulation.js');
    const {initUI,updateGameHUD,setRoadNetworkState}=await import('/src/ui.js');
    const roads=await import('/src/roadNetwork.js');
    const dam=DAMS_DATA.find(d=>d.id==='aji4');
    const simulation=new DamSimulation();simulation.reset(dam);
    window.foundationViewer=new Cesium.Viewer('cesiumContainer',{
      baseLayer:false,baseLayerPicker:false,geocoder:false,animation:false,timeline:false,
      terrainProvider:new Cesium.EllipsoidTerrainProvider(),skyBox:false,skyAtmosphere:false,
      sceneMode:Cesium.SceneMode.SCENE3D,
    });
    initUI({onToggleRoads:visible=>roads.setRoadNetworkVisible(visible),
      onGateChange:value=>{simulation.setGateOpening(value);return simulation.computeGateOutflow();}});
    updateGameHUD(simulation.getMetrics());
    const state=await roads.loadRoadNetwork(window.foundationViewer,dam);
    setRoadNetworkState(state);
    const panel=document.getElementById('settlementsCard');document.body.append(panel);
    panel.classList.remove('collapsed');panel.style.cssText='position:fixed;right:20px;top:20px;width:390px;z-index:10000;background:#0f172a;';
    document.getElementById('damSelectionModal').classList.add('hidden');
    window.foundationViewer.camera.setView({destination:Cesium.Cartesian3.fromDegrees(70.45,22.74,23000),
      orientation:{heading:0,pitch:-Math.PI/2,roll:0}});
    window.roadTest=roads;
    const layer=window.foundationViewer.dataSources.getByName('Aji IV mapped road network')[0];
    return {state,entityCount:layer.entities.values.length,initialShow:layer.show,
      parameterText:document.getElementById('damParameterNote').innerText,
      capacityText:document.getElementById('damList').innerText,
      waterLevel:document.getElementById('hudWaterLevel').innerText};
  });
  assert.equal(result.state.available,true);
  assert.equal(result.entityCount,291);
  assert.equal(result.initialShow,false);
  assert.ok(result.waterLevel.includes('18.88'));
  assert.ok(result.capacityText.includes('39.83'));
  assert.ok(result.parameterText.includes('Published dam parameters'));
  await page.click('#toggleRoadNetworkBtn');
  assert.equal(await page.evaluate(()=>window.foundationViewer.dataSources.getByName('Aji IV mapped road network')[0].show),true);
  assert.equal(await page.$eval('#toggleRoadNetworkBtn',e=>e.getAttribute('aria-pressed')),'true');
  await page.evaluate(async()=>{
    window.foundationViewer.resize();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  mkdirSync('artifacts',{recursive:true});
  await page.screenshot({path:'artifacts/aji4-road-network.png'});
  await page.click('#toggleRoadNetworkBtn');
  assert.equal(await page.evaluate(()=>window.foundationViewer.dataSources.getByName('Aji IV mapped road network')[0].show),false);
  await page.evaluate(async()=>{
    const {DAMS_DATA}=await import('/src/dam.js');
    const state=await window.roadTest.loadRoadNetwork(window.foundationViewer,DAMS_DATA.find(d=>d.id==='jayakwadi'));
    if(state.available || window.foundationViewer.dataSources.getByName('Aji IV mapped road network').length) throw Error('Road layer leaked across dams');
    window.foundationViewer.destroy();
  });
  console.log('Browser foundation checks passed: official parameter display, all road geometries loaded, real Cesium road toggle and layer cleanup.');
} finally {await browser.close();}
