import { test } from "node:test";
import assert from "node:assert/strict";
import type { FieldLimits } from "../../types/domain";
import { credentialRequest } from "./credentials.ts";

const limits = { min_username_length: 3, max_username_length: 12, min_password_length: 8 } as FieldLimits;

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

test("Добавление логина не изменяет существующий пароль", () => {
  const data = form({ username: "  test_9  ", password: "unused" });
  assert.deepEqual(credentialRequest("login", data, true, limits), {
    path: "/auth/link/login", body: { username: "test_9" },
  });
  assert.equal(typeof credentialRequest("login", data, false, limits), "string");
  data.set("password", " 123456 ");
  assert.deepEqual(credentialRequest("login", data, false, limits), {
    path: "/auth/link/login", body: { username: "test_9", password: " 123456 " },
  });
});

test("Проверка логина и длины пароля учитывает настройки сервера и символы Unicode", () => {
  for (const username of ["ab", "a..b", "test_", "abcdef0123456"]) {
    assert.equal(typeof credentialRequest("login", form({ username }), true, limits), "string");
  }
  const password = "⚽12345🥅";
  const data = form({ password, confirm: password });
  assert.equal(typeof credentialRequest("password", data, false, limits), "string");
});

test("Текущий пароль нужен только при смене, подтверждение не попадает в запрос", () => {
  const data = form({ password: "example!", confirm: "different" });
  assert.equal(credentialRequest("password", data, false, limits), "Пароли не совпадают");
  data.set("confirm", "example!");
  assert.equal(credentialRequest("password", data, true, limits), "Введите текущий пароль");
  data.set("current", "old-value");
  assert.deepEqual(credentialRequest("password", data, true, limits), {
    path: "/auth/change-password", body: { current_password: "old-value", new_password: "example!" },
  });
  assert.deepEqual(credentialRequest("password", data, false, limits), {
    path: "/auth/change-password", body: { new_password: "example!" },
  });
});

test("Почта отправляется без пробелов и полей других форм", () => {
  const data = form({ email: " name@example.org ", username: "ignored", password: "unused" });
  assert.deepEqual(credentialRequest("email", data, true), {
    path: "/auth/link/email", body: { email: "name@example.org" },
  });
  assert.equal(credentialRequest("email", form({ email: " " }), false), "Введите email");
});
