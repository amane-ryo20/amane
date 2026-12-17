// pm2.config.cjs
module.exports = {
  apps: [
    {
      name: "amane",
      script: "src/index.ts",
      interpreter: "bun",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "500M",
      env: {
        NODE_ENV: "production",
        PATH: `${process.env.HOME}/.bun/bin:${process.env.PATH}`,
      },
    },
  ],
};

