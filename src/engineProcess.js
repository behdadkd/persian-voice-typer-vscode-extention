// Child process that owns transcribe.dll and the GPU driver. See engineClient.js.
const { Engine, listDevices } = require('./engine');

let engine;

const actions = {
  devices: ({ runtimeDir }) => listDevices(runtimeDir),
  async open({ runtimeDir, backendDir, modelPath, options }) {
    engine = await Engine.open(runtimeDir, modelPath, { ...options, backendDir });
    return {
      device: engine.device,
      deviceType: engine.deviceType,
      devices: options.device === 'cpu' ? null : listDevices(runtimeDir),
    };
  },
  transcribe: ({ pcm, language }) => engine.transcribe(pcm, language),
};

process.on('message', async ({ id, action, args }) => {
  try {
    process.send({ id, result: await actions[action](args) });
  } catch (e) {
    process.send({ id, error: e.message || String(e) });
  }
});

// The VS Code window closed or crashed.
process.on('disconnect', () => process.exit());
