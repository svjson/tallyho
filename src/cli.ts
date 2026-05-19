#!/usr/bin/env node
import { createServer } from './server';
import { loadTallyhoConfig } from './config';
import * as path from 'node:path';

const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: tallyho <path> [port]');
  console.log('  path   Directory containing benchmark snapshot subdirectories or CSV files. Default: .');
  console.log('  port   HTTP port. Default: from config server.port, then 3478.');
  process.exit(0);
}

const dataPath = args[0] ?? '.';
const absoluteDataPath = path.resolve(dataPath);
const config = loadTallyhoConfig(absoluteDataPath);
const portArg = args[1];
const port = Number(portArg ?? config.server.port);
const host = '127.0.0.1';

if (!Number.isInteger(port) || port <= 0) {
  console.error(`Invalid port: ${portArg}`);
  process.exit(1);
}

const server = createServer(dataPath);
server.on('error', error => {
  console.error(`Could not start server on ${host}:${port}: ${error.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`tallyho   http://${host}:${port}`);
  console.log(`data      ${dataPath}`);
});
