import assert from "node:assert/strict";
import { it } from "node:test";
import { passwordHint, validUsername } from "./authErrors.ts";
import { cardNumberError } from "./payment.ts";

it("uses configured account limits without relaxing username rules", () => {
  const limits = { min_username_length: 4, max_username_length: 6, min_password_length: 12 };
  assert.equal(validUsername("abc", limits), false);
  assert.equal(validUsername("abcd", limits), true);
  assert.equal(validUsername("a_b.cd", limits), true);
  assert.equal(validUsername("abcdefg", limits), false);
  assert.equal(validUsername("a..b", limits), false);
  assert.equal(validUsername("-xyz", limits), false);
  assert.match(passwordHint(limits), /12/);
});

it("checks card digits independently of spaces and hyphens", () => {
  const limits = { min_card_digits: 14, max_card_digits: 16 };
  assert.equal(cardNumberError("", limits), null);
  assert.equal(cardNumberError("0000 0000 0000 00", limits), null);
  assert.equal(cardNumberError("0000-0000-0000-0000", limits), null);
  for (const card of ["0".repeat(13), "0".repeat(17), "X" + "0".repeat(15)]) {
    assert.match(cardNumberError(card, limits)!, /14.*16/);
  }
});
