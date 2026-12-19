const { neon } = require('@neondatabase/serverless');
const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);

const JERSEY_COUNT = 7;

// Buat tabel + trigger sekali per instance. Suara tidak bisa diubah/dihapus.
let ready;
const init = () => ready || (ready = (async () => {
  await sql`CREATE TABLE IF NOT EXISTS votes (
    id SERIAL PRIMARY KEY,
    jersey INT NOT NULL,
    voter TEXT NOT NULL UNIQUE,
    ip TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
  )`;
  await sql`CREATE OR REPLACE FUNCTION votes_readonly() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'votes read-only'; END; $$ LANGUAGE plpgsql`;
  await sql`CREATE OR REPLACE TRIGGER votes_no_change
    BEFORE UPDATE OR DELETE ON votes FOR EACH ROW EXECUTE FUNCTION votes_readonly()`;
  await sql`CREATE OR REPLACE TRIGGER votes_no_truncate
    BEFORE TRUNCATE ON votes FOR EACH STATEMENT EXECUTE FUNCTION votes_readonly()`;
})().catch(e => { ready = null; throw e; }));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await init();

    // 1 browser = 1 suara (cookie)
    const m = (req.headers.cookie || '').match(/(?:^|;\s*)voter_id=([a-f0-9]{32})/);
    let voter = m && m[1];
    if (!voter) {
      voter = require('crypto').randomBytes(16).toString('hex');
      res.setHeader('Set-Cookie', `voter_id=${voter}; Max-Age=315360000; Path=/; HttpOnly; Secure; SameSite=Lax`);
    }

    let error = null;
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const id = parseInt(body.id, 10);
      if (!(id >= 1 && id <= JERSEY_COUNT)) {
        res.statusCode = 400;
        error = 'Pilihan tidak valid';
      } else {
        const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
        const rows = await sql`INSERT INTO votes (jersey, voter, ip) VALUES (${id}, ${voter}, ${ip})
                               ON CONFLICT (voter) DO NOTHING RETURNING id`;
        if (!rows.length) error = 'Kamu sudah memilih';
      }
    }

    const counts = {};
    for (let i = 1; i <= JERSEY_COUNT; i++) counts[i] = 0;
    for (const r of await sql`SELECT jersey, COUNT(*)::int AS c FROM votes GROUP BY jersey`) counts[r.jersey] = r.c;
    const mine = await sql`SELECT jersey FROM votes WHERE voter = ${voter}`;

    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ counts, voted: mine.length ? mine[0].jersey : null, error }));
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Server error' }));
  }
};
