-- Read-only. Run before and after the migrations; both results must match.
SELECT status, count(*), md5(string_agg(id || ':' || text, '|' ORDER BY id)) AS fingerprint
FROM confessions GROUP BY status ORDER BY status;
