const ws = new WebSocket("ws://127.0.0.1:8000/ws");

ws.onopen = () => {
  console.log("WebSocket 已连接");
};

ws.onmessage = (event) => {
  console.log("收到消息:", event.data); // hello world
};

ws.onclose = () => {
  console.log("WebSocket 已关闭");
};

ws.onerror = (err) => {
  console.error("WebSocket 错误:", err);
};