const test = require("node:test");
const assert = require("node:assert/strict");
const InviteLink = require("./invite-link.js");
const InviteQr = require("./invite-qr.js");

const HOME = "https://curlygurlfitness.app/";
const FINDER = [
  "1111111",
  "1000001",
  "1011101",
  "1011101",
  "1011101",
  "1000001",
  "1111111"
];

function finderAt(rows, row, col) {
  for (let r = 0; r < 7; r++) {
    assert.equal(rows[row + r].slice(col, col + 7), FINDER[r]);
  }
}

test("invite link QR is a stable matrix with finder patterns", function () {
  const link = InviteLink.inviteJoinUrl("TBMQ2XA8", HOME);
  const matrix = InviteQr.matrix(link);
  assert.equal(matrix.size >= 21, true);
  assert.equal(matrix.size % 4, 1);
  assert.equal(matrix.rows.length, matrix.size);
  matrix.rows.forEach(function (row) {
    assert.equal(row.length, matrix.size);
    assert.equal(/^[01]+$/.test(row), true);
  });
  finderAt(matrix.rows, 0, 0);
  finderAt(matrix.rows, 0, matrix.size - 7);
  finderAt(matrix.rows, matrix.size - 7, 0);
  const again = InviteQr.matrix(link);
  assert.deepEqual(again.rows, matrix.rows);
  const other = InviteQr.matrix(InviteLink.inviteJoinUrl("AAAAAAAA", HOME));
  assert.notDeepEqual(other.rows, matrix.rows);
});
