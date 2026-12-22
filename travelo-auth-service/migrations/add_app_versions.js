// Verzije aplikacija + prošireno stanje uređaja (SN, promjena verzije).
// auth-service sinkronizira modele s alter:false: nova tablica app_versions
// nastaje sama pri startu, ali stupci dodani postojećim tablicama ne — zato ih
// dodajemo ovdje (idempotentno). Pokreni: node migrations/add_app_versions.js
const path = require("path");
const { Client } = require(path.join(__dirname, "..", "..", "travelo-backoffice-service", "node_modules", "pg"));
const cfg = require(path.join(__dirname, "..", "..", "travelo-control-service", "config", "databases_configs.json"));
const c = cfg.auth_service;
(async () => {
  const cl = new Client({ host: c.db_host, port: c.db_port, database: c.db_name, user: c.db_username, password: c.db_pass, ssl: { rejectUnauthorized: false } });
  await cl.connect();
  const upiti = [
    `alter table device_connections add column if not exists serial_number varchar(255)`,
    `alter table device_connections add column if not exists last_username varchar(255)`,
    `alter table device_connections add column if not exists version_changed_at timestamptz`,
    `alter table device_connections add column if not exists previous_version varchar(255)`,
    `alter table device_login_logs add column if not exists serial_number varchar(255)`,
    `alter table app_versions add column if not exists file_url varchar(1000)`,
    `create table if not exists app_versions (
        id serial primary key,
        client varchar(255) not null,
        version varchar(255) not null,
        level varchar(255) not null default 'obavijest',
        message text,
        rok timestamptz,
        file_name varchar(255),
        file_sha256 varchar(255),
        file_size bigint,
        is_active boolean not null default true,
        created_by varchar(255),
        "createdAt" timestamptz not null default now(),
        "updatedAt" timestamptz not null default now()
    )`,
  ];
  // Tablica prvo (stvara je i sync pri startu), pa tek onda njezini novi stupci.
  const tablica = upiti.find((q) => q.includes("create table"));
  await cl.query(tablica);
  for (const q of upiti) if (q !== tablica) await cl.query(q);
  const kol = await cl.query(`select column_name from information_schema.columns where table_name='device_connections' order by ordinal_position`);
  console.log("device_connections:", kol.rows.map((r) => r.column_name).join(", "));
  await cl.end();
})().catch((e) => { console.log("GREŠKA:", e.message); process.exit(1); });
