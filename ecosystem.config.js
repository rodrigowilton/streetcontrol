module.exports = {
  apps: [
    {
      name: 'streetcontrol',
      script: './backend/server.js',
      cwd: '/var/www/streetcontrol',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
        PORT: 3014
      },
      log_file: '/var/log/streetcontrol/combined.log',
      out_file: '/var/log/streetcontrol/out.log',
      error_file: '/var/log/streetcontrol/error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss'
    }
  ]
};
