// The parts of satellite.js this app uses (pure-JS SGP4). Importing the package root
// also pulls in its optional WebAssembly build, which the bundler can't package.
export { twoline2satrec } from '../../node_modules/satellite.js/dist/io.js';
export { propagate, gstime } from '../../node_modules/satellite.js/dist/propagation.js';
export { eciToGeodetic, degreesLat, degreesLong } from '../../node_modules/satellite.js/dist/transforms.js';
