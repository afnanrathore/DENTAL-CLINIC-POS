const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function waitForHealth(timeoutMs = 180000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const request = http.get('http://127.0.0.1:5000/api/health', (response) => {
        response.resume();
        if (response.statusCode === 200) resolve();
        else retry();
      });
      request.on('error', retry);
      function retry() {
        if (Date.now() - started > timeoutMs) {
          reject(new Error('The clinic server did not answer on http://127.0.0.1:5000'));
        } else {
          setTimeout(attempt, 1000);
        }
      }
    };
    attempt();
  });
}

const server = spawn(process.execPath, ['src/server.js'], {
  cwd: path.join(root, 'backend'),
  stdio: 'inherit',
});

let client;

function shutdown() {
  if (client) client.kill();
  server.kill();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

waitForHealth()
  .then(() => {
    console.log('');
    console.log('Clinic server is ready at http://127.0.0.1:5000');
    console.log('Opening the desk at http://127.0.0.1:5173');
    console.log('Admin       admin      Admin@12345');
    console.log('Dentist     a.khan     Dentist@12345');
    console.log('Reception   reception  Reception@12345');
    console.log('');
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    client = spawn(npm, ['run', 'dev'], {
      cwd: path.join(root, 'frontend'),
      stdio: 'inherit',
    });
    client.on('exit', (code) => {
      server.kill();
      process.exit(code ?? 0);
    });
  })
  .catch((error) => {
    console.error(error.message);
    server.kill();
    process.exit(1);
  });
