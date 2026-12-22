// Pohrana feedova nadogradnji: desk (electron-updater) i mobile (APK).
//
//   UPDATES_STORAGE=disk (zadano, test): mape na disku VM-a, nginx ih servira
//     kao /desk-updates/ i /mobile-updates/ — kao dosad.
//   UPDATES_STORAGE=spaces (produkcija, više app VM-ova iza load balancera):
//     DO Spaces (S3). Datoteke nisu ni na jednom VM-u, pa upload i preuzimanje
//     rade isto bez obzira na koji VM load balancer pošalje zahtjev.
//
// Spaces postavke (env):
//   SPACES_ENDPOINT    https://fra1.digitaloceanspaces.com
//   SPACES_REGION      fra1
//   SPACES_BUCKET      npr. travelo-boat-updates
//   SPACES_KEY / SPACES_SECRET   ključ s pravom upisa u bucket
//   SPACES_PUBLIC_URL  javna adresa bucketa (CDN), npr.
//                      https://travelo-boat-updates.fra1.cdn.digitaloceanspaces.com
//   SPACES_PREFIX      opcionalno, npr. "boat/" (zadano prazno)
// Ključevi u bucketu: <prefix>desk/<datoteka>, <prefix>mobile/<datoteka>.
//
// Upload ide u komadima (~5 MB, gateway ne propušta multipart ni velika
// tijela). Iza load balancera komadi mogu stići na različite VM-ove, pa se na
// Spacesu svaki komad odmah šalje kao dio S3 multipart uploada; klijent dobije
// `upload_id` i oznake poslanih dijelova (`upload_parts`, ETag) i vraća ih uz
// sljedeći komad — VM ne drži ništa između komada. (S3 traži dijelove od barem
// 5 MiB osim zadnjeg; portal šalje točno 5 MiB.)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const DISK_DIRS = {
    desk: process.env.DESK_UPDATES_DIR || path.join(ROOT, 'desk_updates'),
    mobile: process.env.MOBILE_UPDATES_DIR || path.join(ROOT, 'mobile_updates'),
};
// Javne putanje u disk načinu (nginx alias).
const DISK_PUBLIC = { desk: '/desk-updates/', mobile: '/mobile-updates/' };

const nacin = () => (String(process.env.UPDATES_STORAGE || 'disk').toLowerCase() === 'spaces' ? 'spaces' : 'disk');

// ── Disk ────────────────────────────────────────────────────────────────────

const osiguran = (dir) => { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); };

const disk = {
    async upload(kind, filename, index, total, buf) {
        const dir = DISK_DIRS[kind];
        const tmpDir = path.join(dir, '.uploading');
        osiguran(dir);
        osiguran(tmpDir);
        const tmp = path.join(tmpDir, filename + '.part');
        if (index === 0) fs.writeFileSync(tmp, buf);
        else fs.appendFileSync(tmp, buf);
        if (index < total - 1) return { finished: false };
        const fin = path.join(dir, filename);
        if (fs.existsSync(fin)) fs.rmSync(fin, { force: true });
        fs.renameSync(tmp, fin);
        return { finished: true };
    },
    async list(kind) {
        const dir = DISK_DIRS[kind];
        if (!fs.existsSync(dir)) return [];
        return fs.readdirSync(dir)
            .filter((f) => !f.startsWith('.') && fs.statSync(path.join(dir, f)).isFile())
            .map((f) => {
                const st = fs.statSync(path.join(dir, f));
                return { name: f, size: st.size, updated_at: st.mtime };
            });
    },
    async exists(kind, name) { return fs.existsSync(path.join(DISK_DIRS[kind], name)); },
    async remove(kind, name) {
        const p = path.join(DISK_DIRS[kind], name);
        if (!fs.existsSync(p)) return false;
        fs.rmSync(p, { force: true });
        return true;
    },
    async rename(kind, from, to) {
        const dir = DISK_DIRS[kind];
        osiguran(dir);
        const t = path.join(dir, to);
        if (fs.existsSync(t)) fs.rmSync(t, { force: true });
        fs.renameSync(path.join(dir, from), t);
    },
    async readText(kind, name) {
        const p = path.join(DISK_DIRS[kind], name);
        return fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : null;
    },
    async info(kind, name) {
        const p = path.join(DISK_DIRS[kind], name);
        if (!fs.existsSync(p)) return null;
        const h = crypto.createHash('sha256');
        await new Promise((res, rej) => fs.createReadStream(p).on('data', (d) => h.update(d)).on('end', res).on('error', rej));
        return { size: fs.statSync(p).size, sha256: h.digest('hex') };
    },
    publicUrl(kind, name) { return DISK_PUBLIC[kind] + encodeURIComponent(name); },
};

// ── Spaces (S3) ─────────────────────────────────────────────────────────────

let s3 = null;
const S3 = () => {
    if (s3) return s3;
    const { S3Client } = require('@aws-sdk/client-s3');
    if (!process.env.SPACES_BUCKET || !process.env.SPACES_KEY || !process.env.SPACES_SECRET) {
        throw new Error('Spaces nije podešen (SPACES_BUCKET / SPACES_KEY / SPACES_SECRET).');
    }
    s3 = new S3Client({
        endpoint: process.env.SPACES_ENDPOINT || 'https://fra1.digitaloceanspaces.com',
        region: process.env.SPACES_REGION || 'fra1',
        forcePathStyle: process.env.SPACES_PATH_STYLE === '1',
        credentials: { accessKeyId: process.env.SPACES_KEY, secretAccessKey: process.env.SPACES_SECRET },
    });
    return s3;
};
const cmd = () => require('@aws-sdk/client-s3');
const bucket = () => process.env.SPACES_BUCKET;
const kljuc = (kind, name) => `${process.env.SPACES_PREFIX || ''}${kind}/${name}`;

// latest.yml i ostali manifesti se ne smiju dugo držati u CDN-u — inače
// uređaji vide staru verziju i nakon aktivacije nove.
const cacheZa = (name) => (/\.(yml|staged)$/i.test(name) ? 'no-cache, max-age=0' : 'public, max-age=86400');
const tipZa = (name) => (/\.apk$/i.test(name) ? 'application/vnd.android.package-archive'
    : /\.ya?ml$/i.test(name) ? 'text/yaml; charset=utf-8'
        : /\.cer$/i.test(name) ? 'application/pkix-cert' : 'application/octet-stream');
const zajedno = (name) => ({ ACL: 'public-read', CacheControl: cacheZa(name), ContentType: tipZa(name) });

const spaces = {
    async upload(kind, filename, index, total, buf, uploadId, uploadParts) {
        const c = cmd();
        const Key = kljuc(kind, filename);
        if (total === 1) {
            await S3().send(new c.PutObjectCommand({ Bucket: bucket(), Key, Body: buf, ...zajedno(filename) }));
            return { finished: true };
        }
        let id = uploadId;
        if (index === 0) {
            const r = await S3().send(new c.CreateMultipartUploadCommand({ Bucket: bucket(), Key, ...zajedno(filename) }));
            id = r.UploadId;
        }
        if (!id) throw new Error('Nedostaje upload_id za nastavak uploada.');
        const up = await S3().send(new c.UploadPartCommand({ Bucket: bucket(), Key, UploadId: id, PartNumber: index + 1, Body: buf }));
        const dosad = (Array.isArray(uploadParts) ? uploadParts : [])
            .filter((p) => p && Number(p.PartNumber) > 0 && Number(p.PartNumber) !== index + 1 && p.ETag)
            .map((p) => ({ PartNumber: Number(p.PartNumber), ETag: String(p.ETag) }));
        let dijelovi = [...dosad, { PartNumber: index + 1, ETag: up.ETag }];
        if (index < total - 1) return { finished: false, upload_id: id, upload_parts: dijelovi };
        // Zadnji komad: oznake dijelova donosi klijent (prethodne su možda
        // poslali drugi VM-ovi). Ako ih nema sve, čitaju se sa Spacesa.
        if (dijelovi.length !== total) {
            dijelovi = [];
            let marker;
            do {
                const l = await S3().send(new c.ListPartsCommand({ Bucket: bucket(), Key, UploadId: id, PartNumberMarker: marker }));
                for (const p of l.Parts || []) dijelovi.push({ PartNumber: p.PartNumber, ETag: p.ETag });
                marker = l.IsTruncated ? l.NextPartNumberMarker : undefined;
            } while (marker);
        }
        if (dijelovi.length !== total) {
            throw new Error(`Na Spacesu je ${dijelovi.length} od ${total} dijelova — ponovi upload.`);
        }
        dijelovi.sort((a, b) => a.PartNumber - b.PartNumber);
        await S3().send(new c.CompleteMultipartUploadCommand({ Bucket: bucket(), Key, UploadId: id, MultipartUpload: { Parts: dijelovi } }));
        return { finished: true };
    },
    async list(kind) {
        const c = cmd();
        const pre = kljuc(kind, '');
        const out = [];
        let token;
        do {
            const r = await S3().send(new c.ListObjectsV2Command({ Bucket: bucket(), Prefix: pre, ContinuationToken: token }));
            for (const o of r.Contents || []) {
                const name = o.Key.slice(pre.length);
                if (!name || name.includes('/')) continue;
                out.push({ name, size: o.Size, updated_at: o.LastModified });
            }
            token = r.IsTruncated ? r.NextContinuationToken : undefined;
        } while (token);
        return out;
    },
    async exists(kind, name) {
        try {
            await S3().send(new (cmd().HeadObjectCommand)({ Bucket: bucket(), Key: kljuc(kind, name) }));
            return true;
        } catch (e) {
            if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return false;
            throw e;
        }
    },
    async remove(kind, name) {
        if (!(await spaces.exists(kind, name))) return false;
        await S3().send(new (cmd().DeleteObjectCommand)({ Bucket: bucket(), Key: kljuc(kind, name) }));
        return true;
    },
    async rename(kind, from, to) {
        const c = cmd();
        await S3().send(new c.CopyObjectCommand({
            Bucket: bucket(),
            Key: kljuc(kind, to),
            CopySource: encodeURI(`${bucket()}/${kljuc(kind, from)}`),
            MetadataDirective: 'REPLACE',
            ...zajedno(to),
        }));
        await S3().send(new c.DeleteObjectCommand({ Bucket: bucket(), Key: kljuc(kind, from) }));
    },
    async readText(kind, name) {
        try {
            const r = await S3().send(new (cmd().GetObjectCommand)({ Bucket: bucket(), Key: kljuc(kind, name) }));
            return await r.Body.transformToString('utf-8');
        } catch (e) {
            if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NoSuchKey') return null;
            throw e;
        }
    },
    async info(kind, name) {
        try {
            const r = await S3().send(new (cmd().GetObjectCommand)({ Bucket: bucket(), Key: kljuc(kind, name) }));
            const h = crypto.createHash('sha256');
            let size = 0;
            for await (const d of r.Body) { h.update(d); size += d.length; }
            return { size, sha256: h.digest('hex') };
        } catch (e) {
            if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NoSuchKey') return null;
            throw e;
        }
    },
    publicUrl(kind, name) {
        const base = String(process.env.SPACES_PUBLIC_URL || '').replace(/\/$/, '');
        return `${base}/${kljuc(kind, encodeURIComponent(name))}`;
    },
};

const storage = () => (nacin() === 'spaces' ? spaces : disk);

module.exports = { storage, nacin };
