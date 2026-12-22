// Executed locally on the database container. No credentials on the command line.
const env = process.env;
function worked(result) {
  if (!result || result.ok !== 1) throw new Error("MongoDB command failed");
  return result;
}
const existing = require("fs").existsSync("/data/configdb/initialized");
const host = env.FOOTBO_DB_HOST + ":27017";
const roles = [
  ["footbo_writer", env.FOOTBO_DB_WRITER, "readWrite"],
  ["footbo_reader", env.FOOTBO_DB_READER, "read"],
  ["footbo_backup", env.FOOTBO_DB_BACKUP, "read"],
];
const passwords = [env.FOOTBO_DB_ADMIN, ...roles.map(item => item[1])];
if (new Set(passwords).size !== 4 || passwords.some(p => !p || p.length < 24)) {
  throw new Error("Use four distinct service credentials of at least 24 characters");
}
const admin = db.getSiblingDB("admin");
const nameOfDB = env.FOOTBO_DB_NAME;
if (!/^(football_bot|restore_[a-z0-9_]{1,40})$/.test(nameOfDB))
  throw new Error("Unexpected database name");
const users = db.getSiblingDB(nameOfDB);
let info = admin.hello();
if (!info.setName) {
  if (existing || !info.isreplicaset) throw new Error("Unexpected topology");
  worked(admin.runCommand({replSetInitiate: {_id: "footbo", members: [{_id: 0, host}]}}));
}
for (let attempt = 0; attempt < 60; attempt++) {
  info = admin.hello();
  if (info.isWritablePrimary) break;
  sleep(1000);
}
if (!info.isWritablePrimary || info.setName !== "footbo" || info.me !== host ||
    info.hosts.length !== 1) throw new Error("Unexpected primary");
const login = (database, name, password) => {
  const result = database.auth(name, password);
  if (!(result === 1 || result.ok === 1)) throw new Error("Authentication failed");
};
try {
  login(admin, "footbo_admin", env.FOOTBO_DB_ADMIN);
} catch (e) {
  if (existing) throw new Error("Administrator mismatch");
  admin.createUser({user: "footbo_admin", pwd: env.FOOTBO_DB_ADMIN, roles: ["root"]});
  login(admin, "footbo_admin", env.FOOTBO_DB_ADMIN);
}
const config = admin.runCommand({replSetGetConfig: 1}).config;
if (config.members.length !== 1 || config.members[0].host !== host) throw new Error("Unexpected configuration");
const root = admin.getUser("footbo_admin");
if (root.roles.length !== 1 || root.roles[0].role !== "root" || root.roles[0].db !== "admin")
  throw new Error("Unexpected administrator grants");
for (const [name, password, role] of roles) {
  let record = users.getUser(name);
  if (!record && !existing) {
    users.createUser({user: name, pwd: password, roles: [role]});
    record = users.getUser(name);
  }
  if (!record || record.roles.length !== 1 || record.roles[0].role !== role ||
      record.roles[0].db !== nameOfDB) throw new Error("Unexpected service grants");
  const probe = new Mongo("mongodb://127.0.0.1:27017/?directConnection=true").getDB(nameOfDB);
  login(probe, name, password);
  worked(probe.runCommand({find: "games", filter: {}, limit: 1}));
}
