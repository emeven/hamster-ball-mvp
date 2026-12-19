"""Bake local R3/ART-004 meshes into a small atlas for the race's low-GPU tier.

Run from repository root with the runner started. Does not fetch external assets.
"""
import base64
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN', '/usr/bin/chromium'),
                                 args=['--no-sandbox', '--enable-unsafe-swiftshader',
                                       '--use-gl=angle', '--use-angle=swiftshader'])
    page = browser.new_page()
    page.route('**/main.mjs', lambda r: r.fulfill(body='', content_type='text/javascript'))
    page.goto('http://127.0.0.1:2568/race/')
    result = page.evaluate("""async()=>{
      const T=await import('three');
      const {loadAsset}=await import('/v3/view/assets.mjs');
      const load=name=>loadAsset('/v3/assets/'+name+'.glb',()=>false);
      const [mall,zone,...actors]=await Promise.all([
        'level-003/mall','level-004/districts','art-004/actors/Hamster','art-004/actors/Mouse'
      ].map(load));
      const canvas=document.createElement('canvas'),c=canvas.getContext('2d'),tile=192;
      canvas.width=tile*6;canvas.height=tile*5;
      const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
      renderer.setSize(384,384);
      const scene=new T.Scene(), sun=new T.DirectionalLight(0xffecd4,2.05);
      sun.position.set(-4,8,4);
      scene.add(sun,new T.HemisphereLight(0xfffaff,0xffd3b8,1.87));
      const camera=new T.OrthographicCamera(-1,1,1,-1,.01,100);
      function draw(node,index,tilt=0,yaw=0){
        scene.add(node);node.rotation.y=yaw;
        const box=new T.Box3().setFromObject(node,true),size=box.getSize(new T.Vector3());
        const center=box.getCenter(new T.Vector3());
        camera.position.copy(center).add(new T.Vector3(0,20*Math.sin(tilt),20*Math.cos(tilt)));
        camera.lookAt(center);
        camera.zoom=1.96/Math.max(size.x,size.y*Math.cos(tilt)+size.z*Math.sin(tilt));
        camera.updateProjectionMatrix();
        renderer.render(scene,camera);
        c.drawImage(renderer.domElement,(index%6)*tile,Math.floor(index/6)*tile,tile,tile);
        node.removeFromParent();
      }
      ['Bakery','Seedshop','Orchard','Citrus','Till','Rack','ClockCottage','Home',
       'Frame','EarArch','Engine','Hoist','Crate','BiscuitBox','Clearance','Oranges',
       'Handcart','Seed'].forEach((name,i)=>{
         const m=mall.scene.getObjectByName(name)??zone.scene.getObjectByName(name);
         draw(m,i,i>=12?.085:.02);
       });
      for(const [i,gltf] of actors.entries()){
        const mixer=new T.AnimationMixer(gltf.scene);
        for(const [j,name] of ['Run','Run','Run','Run','Jump','Idle'].entries()){
          const clip=T.AnimationClip.findByName(gltf.animations,name);
          mixer.stopAllAction();
          mixer.clipAction(clip).play();
          mixer.update(clip.duration*(j<4?j/4:.45));
          draw(gltf.scene,18+i*6+j,.26,j===5?0:Math.PI);
        }
      }
      return canvas.toDataURL('image/webp',.84).split(',')[1];
    }""")
    Path('apps/client/src/race/sprint.webp').write_bytes(base64.b64decode(result))
    browser.close()
