const client = 'client'
const server = 'server'
const send = label => ({ kind: 'message', from: client, to: server, label })
const receive = label => ({ kind: 'message', from: server, to: client, label })
const state = (on, label) => ({ kind: 'note', on, label })
const phase = label => ({ kind: 'span', from: client, to: server, label })

export const tcpSequence = {
  title: 'TCP 连接建立与断开',
  participants: [{ id: client, label: '客户端' }, { id: server, label: '服务端' }],
  steps: [
    phase('建立连接 · 三次握手'),
    state(client, 'CLOSED'),
    state(server, 'LISTEN'),
    send('SYN   seq=x'),
    state(client, 'SYN-SENT'),
    receive('SYN + ACK   seq=y, ack=x+1'),
    state(server, 'SYN-RECEIVED'),
    send('ACK   seq=x+1, ack=y+1'),
    state(client, 'ESTABLISHED'),
    state(server, 'ESTABLISHED'),
    phase('数据传输 · 双向交换'),
    phase('正常关闭 · 四次挥手'),
    send('FIN + ACK   seq=u'),
    state(client, 'FIN-WAIT-1'),
    receive('ACK   ack=u+1'),
    state(server, 'CLOSE-WAIT'),
    state(client, 'FIN-WAIT-2'),
    phase('连接半关闭 · 服务端仍可发送数据'),
    receive('FIN + ACK   seq=w, ack=u+1'),
    state(server, 'LAST-ACK'),
    send('ACK   ack=w+1'),
    state(client, 'TIME-WAIT'),
    state(server, 'CLOSED'),
    state(client, '等待 2 MSL 后 CLOSED'),
  ],
}
