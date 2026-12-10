ssh root@159.65.145.51
cd /var/www/kcjewellers
./deploy.sh

To add a domain as reseller:
sudo nano /etc/nginx/sites-available/kcjewellers


# FRONTEND - Reseller: Silver Lining Jewels
server {
    server_name silverliningjewels.com www.silverliningjewels.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
    listen 443 ssl;
}

sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d gauravsoftwares.tech -d www.gauravsoftwares.tech

command to kill one drive error     
Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue

Database access query :
rm -rf /var/www/kcjewellers/public/uploads/web_products/*

command to access database 
sudo -u postgres psql -d kcjewellers
DELETE FROM web_products WHERE barcode = '100001';

DELETE FROM web_products 
WHERE subcategory_id = 262;

SELECT * FROM web_subcategories;SELECT * FROM web_categories;

# 1. Clean up npm's hidden cache (this can eat gigabytes over time)
npm cache clean --force

# 2. Clear out old PM2 logs
pm2 flush

# 3. Clean up old system journals (keeps only the last 2 days of server logs)
sudo journalctl --vacuum-time=2d

# 4. Remove unused Ubuntu packages
sudo apt-get autoremove -y
sudo apt-get clean

DELETE FROM reseller_erp_stock_pieces
WHERE reseller_user_id = 11
  AND status = 'sold';

Get tally ready for connection : 
F1
Settings
Select Connectivity.
TallyPrime acts as to Server (or Both).
"Enable ODBC" -> Yes.
Set the Port to 9000.
Ctrl + A

Create a customer ledger :
create -> ledger -> customer name type -> sundry debtors -> ctrl+A ( to save)
## Site “can’t be reached” / ERR_CONNECTION_REFUSED

- **Wrong hostname:** Production storefronts use **`*.co.in`** (e.g. `kcjewellers.co.in`) and each reseller `custom_domain`. Opening bare **`kcjewellers.com`** often shows *connection refused* if that domain has no nginx `server_name` or DNS A record.
- **On the VPS** (`159.65.145.51`): `pm2 status` — both **`kc-frontend`** (port **3001**) and **`kc-backend`** (port **4000**) must be `online`. `curl -s http://127.0.0.1:4000/api/health` should return `{"ok":true,...}`.
- **Nginx:** Each domain needs a `server` block proxying `/` → `127.0.0.1:3001` and `/api` → backend (see reseller blocks above). After `./deploy.sh`, `scripts/ensure-frontend-after-deploy.js` restarts frontend/backend if they are down.
- **New reseller domain:** Add `server_name`, `nginx -t`, `reload`, then `certbot --nginx -d …`.

## ?? License
Proprietary - Gaurav Softwares
---
