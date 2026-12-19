// Deliberately separate from the V0.1 listener and its Colyseus upgrade handler.
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import express from 'express';
import {installReader} from './runner/diagnostics/reader.mjs';
import {attachRunner} from './runner/index.mjs';
import {attachRace} from './race/index.mjs';
const app = express();
const dir = path => fileURLToPath(new URL(path, import.meta.url));
app.disable('x-powered-by');
installReader(app);
app.get('/', (_, res) => res.redirect('/v3/'));
app.get('/health', (_, res) => res.json({ok:true, service:'squeak-out-runner'}));
app.use('/v3/assets/ui-004', express.static(dir('../../client/public/assets/ui-004/')));
app.use('/v3/assets/level-004', express.static(dir('../../client/public/assets/level-004/')));
app.use('/v3/assets/level-003', express.static(dir('../../client/public/assets/level-003/')));
app.use('/v3/assets/art-004', express.static(dir('../../client/public/v3/assets/art-004/')));
app.use('/v3/assets/characters', express.static(dir('../../client/public/v3/assets/characters/')));
app.use('/v3/three', express.static(dir('../../client/node_modules/three/build/')));
for(const file of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js']) {
  app.get('/v3/addons/'+file, (_,res)=>res.sendFile(dir('../../client/node_modules/three/examples/jsm/'+file)));
}
app.use('/v3/shared', express.static(dir('../../../packages/shared/src/runner/')));
app.use('/v3', express.static(dir('../../client/src/runner/')));
app.use('/race/assets/ui-004',express.static(dir('../../client/public/assets/ui-004/')));
app.use('/race',express.static(dir('../../client/src/race/')));
const server = http.createServer(app);
attachRace(server,attachRunner(null));
server.listen(Number(process.env.RUNNER_PORT || 2568), () => {
  console.log('Squeak Out → http://localhost:' + server.address().port + '/v3/');
});
