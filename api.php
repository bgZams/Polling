<?php
header('Content-Type: application/json');

const JERSEY_COUNT = 7;

$dir = __DIR__ . '/data';
if (!is_dir($dir)) mkdir($dir, 0750, true);

$db = new PDO('sqlite:' . $dir . '/polling.sqlite');
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$db->exec("CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jersey INTEGER NOT NULL,
  voter TEXT NOT NULL UNIQUE,
  ip TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
)");
// Suara tidak bisa diubah atau dihapus lewat SQL
$db->exec("CREATE TRIGGER IF NOT EXISTS votes_no_update BEFORE UPDATE ON votes BEGIN SELECT RAISE(ABORT, 'votes read-only'); END");
$db->exec("CREATE TRIGGER IF NOT EXISTS votes_no_delete BEFORE DELETE ON votes BEGIN SELECT RAISE(ABORT, 'votes read-only'); END");

// 1 browser = 1 suara (cookie)
$voter = $_COOKIE['voter_id'] ?? '';
if (!preg_match('/^[a-f0-9]{32}$/', $voter)) {
    $voter = bin2hex(random_bytes(16));
    setcookie('voter_id', $voter, ['expires' => time() + 315360000, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax']);
}

$error = null;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $in = json_decode(file_get_contents('php://input'), true);
    $id = (int)($in['id'] ?? 0);
    if ($id < 1 || $id > JERSEY_COUNT) {
        http_response_code(400);
        $error = 'Pilihan tidak valid';
    } else {
        try {
            $db->prepare('INSERT INTO votes (jersey, voter, ip) VALUES (?, ?, ?)')
               ->execute([$id, $voter, $_SERVER['REMOTE_ADDR'] ?? '']);
        } catch (PDOException $e) {
            $error = 'Kamu sudah memilih';
        }
    }
}

$counts = array_fill(1, JERSEY_COUNT, 0);
foreach ($db->query('SELECT jersey, COUNT(*) c FROM votes GROUP BY jersey') as $r) {
    $counts[(int)$r['jersey']] = (int)$r['c'];
}
$st = $db->prepare('SELECT jersey FROM votes WHERE voter = ?');
$st->execute([$voter]);
$voted = $st->fetchColumn();

echo json_encode(['counts' => $counts, 'voted' => $voted ? (int)$voted : null, 'error' => $error]);
