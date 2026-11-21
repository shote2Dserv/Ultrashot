socket.on('chat_message', ({ text }) => {
  const room = rooms[socket.roomId];
  if (!room) return;
  const player = room.players.find(p => p.id === socket.id);
  if (!player || player.mutedUntil > Date.now()) return socket.emit('error_msg', 'Ты замьючен');
  if (!text || text.length > 200) return;

  // ===== КОМАНДЫ МОДЕРАЦИИ =====
  if (text.startsWith('/')) {
    const args = text.slice(1).split(' ');
    const cmd = args[0].toLowerCase();
    const targetName = args[1];
    const value = args[2];
    
    // Ищем игрока по имени
    const target = room.players.find(p => p.user.username.toLowerCase() === (targetName || '').toLowerCase());
    
    // Проверка прав
    const myRole = socket.user.role;
    const isAdmin = myRole === 'creator' || myRole === 'admin';
    const isMod = isAdmin || myRole === 'moderator';

    if (cmd === 'kick') {
      if (!isMod) return socket.emit('error_msg', 'Нет прав (нужен Модер+)');
      if (!target) return socket.emit('error_msg', 'Игрок не найден');
      if (target.user.role === 'creator' && myRole !== 'creator') return socket.emit('error_msg', 'Нельзя кикнуть Создателя');
      io.to(target.id).emit('kicked');
      room.players = room.players.filter(p => p.id !== target.id);
      io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      io.to(socket.roomId).emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ff0000', text: 'Игрок ' + target.user.username + ' кикнут.', time: Date.now() });
    }
    else if (cmd === 'mute') {
      if (!isMod) return socket.emit('error_msg', 'Нет прав (нужен Модер+)');
      if (!target) return socket.emit('error_msg', 'Игрок не найден');
      target.mutedUntil = Date.now() + 5 * 60 * 1000; // Мут на 5 минут
      io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      io.to(socket.roomId).emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ff0000', text: 'Игрок ' + target.user.username + ' замьючен на 5 мин.', time: Date.now() });
    }
    else if (cmd === 'role') {
      if (!isAdmin) return socket.emit('error_msg', 'Нет прав (нужен Админ+)');
      if (!target) return socket.emit('error_msg', 'Игрок не найден');
      const validRoles = ['player', 'helper', 'moderator', 'admin'];
      if (myRole === 'creator') validRoles.push('creator');
      if (!validRoles.includes(value)) return socket.emit('error_msg', 'Неверная роль');
      if (target.user.role === 'creator' && myRole !== 'creator') return socket.emit('error_msg', 'Нельзя менять роль Создателя');
      
      setUserRole(target.user.id, value);
      target.user.role = value; // Обновляем в памяти комнаты
      io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      io.to(socket.roomId).emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ff0000', text: target.user.username + ' теперь ' + value, time: Date.now() });
    }
    else {
      socket.emit('error_msg', 'Неизвестная команда. Доступно: /kick, /mute, /role');
    }
    return;
  }

  // ===== ОБЫЧНОЕ СООБЩЕНИЕ =====
  const msg = { name: socket.user.username, role: socket.user.role, color: ROLE_COLORS[socket.user.role], text, time: Date.now() };
  room.messages.push(msg);
  if (room.messages.length > 100) room.messages.shift();
  io.to(socket.roomId).emit('chat_message', msg);
});
