import http from 'http';
import handler from '../api/proxy.js';

const PORT = 3001;

const server = http.createServer(async (req, res) => {
  // Add CORS headers for local development
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Accept');

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    return res.end();
  }

  // Parse url and query
  const fullUrl = new URL(req.url, `http://localhost:${PORT}`);
  req.query = Object.fromEntries(fullUrl.searchParams.entries());

  // Polyfill Express / Vercel response helpers
  res.status = function (statusCode) {
    res.statusCode = statusCode;
    return res;
  };
  res.json = function (obj) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = function (data) {
    res.end(data);
    return res;
  };

  try {
    await handler(req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err.message }));
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Claimr Dev Proxy] Listening on http://localhost:${PORT}/api/proxy`);
});

