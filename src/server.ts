import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { loadBenchmarkData } from './data';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export function createServer(dataPath: string): http.Server {
  const publicDir = path.join(__dirname, 'public');

  return http.createServer((req, res) => {
    try {
      const requestPath = decodeURIComponent((req.url ?? '/').split('?')[0]);

      if (requestPath === '/api/benchmarks') {
        try {
          sendJson(res, loadBenchmarkData(dataPath));
        } catch (error) {
          sendError(res, 500, error instanceof Error ? error.message : 'Failed to load benchmark data');
        }
        return;
      }

      const staticPath = requestPath === '/' ? '/index.html' : requestPath;
      const filePath = path.resolve(publicDir, `.${staticPath}`);
      if (!filePath.startsWith(path.resolve(publicDir))) {
        sendError(res, 403, 'Forbidden');
        return;
      }

      const content = fs.readFileSync(filePath, 'utf8');
      res.statusCode = 200;
      res.setHeader('content-type', MIME_TYPES[path.extname(filePath)] ?? 'text/plain; charset=utf-8');
      res.end(content);
    } catch (error) {
      sendError(res, 404, error instanceof Error ? error.message : 'Not found');
    }
  });
}

function sendJson(res: http.ServerResponse, value: unknown): void {
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
}

function sendError(res: http.ServerResponse, statusCode: number, message: string): void {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error: message }));
}
