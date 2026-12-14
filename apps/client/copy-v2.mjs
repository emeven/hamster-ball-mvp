import {copyFileSync} from 'node:fs';
for(const f of ['three.module.min.js','three.core.min.js','LICENSE']){
 const from=f==='LICENSE'?'LICENSE':'build/'+f;
 copyFileSync('node_modules/three/'+from,'dist/v2/'+f);
}
