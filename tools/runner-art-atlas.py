"""Bake the approved GLBs once for phones without WebGL. Run from the repository root."""
import base64
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    page=browser.new_page()
    page.route('**/main.mjs',lambda r:r.fulfill(body='',content_type='text/javascript'))
    page.goto('http://127.0.0.1:'+os.getenv('RUNNER_PORT','2568')+'/v3/')
    encoded=page.evaluate("""async()=>{
      const T=await import('three');
      const {loadAsset}=await import('./view/assets.mjs');
      const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
      const scene=new T.Scene(), sun=new T.DirectionalLight(0xffecd4,2.05);
      sun.position.set(-4,8,4);
      scene.add(sun,new T.HemisphereLight(0xfffaff,0xffd3b8,1.87));
      renderer.setSize(192,192);
      const sheet=document.createElement('canvas'), c=sheet.getContext('2d');
      sheet.width=7*192; sheet.height=192;
      const names=['Seed','Magnet','Double','Shield','Mystery','Bomb','Mystery'];
      for(const [i,name] of names.entries()) {
        const gltf=await loadAsset('/v3/assets/art-004/models/'+name+'.glb',()=>false);
        const obj=gltf.scene;
        if(i===1) obj.rotation.z=-14*Math.PI/180;
        if(i===6) {
          const mixer=new T.AnimationMixer(obj);
          mixer.clipAction(gltf.animations[0]).play();
          mixer.update(.49);
        }
        if(i===6) obj.position.x=.42;
        const d=i===0 ? .145 : i===6 ? .9 : .44;
        const camera=new T.OrthographicCamera(-d,d,d,-d,.01,10);
        camera.position.set(0,.24,3);
        camera.lookAt(0,0,0);
        scene.add(obj);
        renderer.render(scene,camera);
        c.drawImage(renderer.domElement,192*i,0);
        scene.remove(obj);
      }
      return sheet.toDataURL('image/webp',.95).split(',')[1];
    }""")
    Path('apps/client/src/runner/art/art-004.webp').write_bytes(base64.b64decode(encoded))
    browser.close()
