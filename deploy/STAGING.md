# LEDAR | ليدار — دليل النشر التجريبي (Staging) على Ubuntu 24.04

هذا الدليل مخصّص لخادم `ledar-staging` المنفصل على Ubuntu 24.04، ببيانات `TEST` فقط، ومنافذ عامة `80/443` فقط عبر HTTPS.

## 1. المتطلبات على خادم Ubuntu 24.04 نظيف

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

## 2. سحب المشروع وتجهيز ملف البيئة `.env`

```bash
git clone <REPO_URL> /opt/ledar-staging
cd /opt/ledar-staging
cp .env.example .env
chmod 600 .env
```

عبّئ جميع المتغيرات داخل `.env` على الخادم فقط (لا ترفعه إلى Git أبداً)، مع توليد `DJANGO_SECRET_KEY` و`DB_PASSWORD` و`LEDAR_TEST_SEED_PASSWORD` جديدة وقوية.

## 3. بناء وتشغيل الحاويات

```bash
cd /opt/ledar-staging
docker compose up -d --build
docker compose ps
```

تُشغَّل ترحيلات قاعدة البيانات (`migrate`) وجمع الملفات الثابتة (`collectstatic`) تلقائياً عند إقلاع حاوية `backend`، ويمكن تشغيل الترحيلات يدوياً عند الحاجة بأمر واحد:

```bash
docker compose exec backend python manage.py migrate --noinput
```

## 4. بذر بيانات TEST فقط (أمر واحد)

```bash
docker compose exec backend python manage.py seed_test_data
```

## 5. التحقق الحي عبر HTTPS

```bash
curl -fsS https://<STAGING_DOMAIN>/api/v1/health/
curl -I https://<STAGING_DOMAIN>/admin/
curl -I https://<STAGING_DOMAIN>/docs/
```

يجب أن يرجع `/api/v1/health/` استجابة `200 OK` فيها اسم النظام والإصدار وتاريخ البناء، وأن يرجع `/admin/` و`/docs/` استجابة `404`.

## 6. النسخ الاحتياطي لقاعدة البيانات (أمر واحد)

```bash
chmod +x deploy/scripts/backup-db.sh
sudo mkdir -p /var/backups/ledar && sudo chown "$USER":"$USER" /var/backups/ledar
./deploy/scripts/backup-db.sh
```

تُحفظ النسخ الاحتياطية المضغوطة في `/var/backups/ledar/ledar_staging_<UTC_TIMESTAMP>.sql.gz` بصلاحية `600`.
