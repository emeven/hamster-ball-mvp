// Versioned wire contract. All absolute input times are relative to the round
// start on the server's monotonic clock, in ms. Snapshot units are U and U/s.
export const PATH = '/v3/ws';
export const DT = 1000 / 60;
export const controls = { A: ['left', 'right'], B: ['up', 'down'] };
export const routes = {full:'失控购物车', sample:'分路与合流', drill:'折返练习'};
export const validCode = code => /^\d{6}$/.test(code);
export const makeCode = () => String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
