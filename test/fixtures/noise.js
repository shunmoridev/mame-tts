// 音の比較を毎回同じ条件で行うための、種を固定した雑音
export default (n, seed) => { let s = seed >>> 0; const u = () => ((s = Math.imul(s, 1664525) + 1013904223 >>> 0) + 1) / 4294967297; return Float32Array.from({ length: n }, () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u())); };
