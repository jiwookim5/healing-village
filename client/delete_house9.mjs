import { io } from "socket.io-client";

const socket = io("http://localhost:3001");

socket.on("connect", () => {
  socket.emit("join", { nickname: "ㅅㅂ", appearance: {} });
  socket.emit("house:delete", { id: 9 });
  setTimeout(async () => {
    const res = await fetch("http://localhost:3001/houses");
    const data = await res.json();
    console.log("remaining:", JSON.stringify(data));
    socket.close();
    process.exit(0);
  }, 1000);
});
