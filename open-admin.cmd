@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "server-data\admin-key.txt" (
  echo 管理员密钥（请勿发给玩家）：
  type "server-data\admin-key.txt"
) else (
  echo 请先启动 start-server.cmd
)
start "" "http://127.0.0.1:5185/?page=admin"
pause
