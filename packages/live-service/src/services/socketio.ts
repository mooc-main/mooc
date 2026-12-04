import { Device as DeviceFn } from 'mediasoup-client'
import { AppData, Consumer, DtlsParameters, Producer, RtpCapabilities, Transport, TransportOptions } from "mediasoup-client/types"
import { useEffect, useRef, useState } from "react"
import { io, Socket } from "socket.io-client"
import { generateUUID } from "./consumer-id"
import { ControlStateNamesType, ProducerTypes, useMediasoup, UseMediaStreamType } from "./live-hook"

type LiveRoomInfo = {
  personCount?: number
  historyPersonCount?: number
}

export type UserType = {
  username: string
  role: string
  _id?: string
  roleInfo?: RoleType
}

export type RoleType = {
  _id?: string;
  name: string,
  createTime: Date,
  editUserId?: string,
  code?: string,
  createUserId: string
  permissions: string[]
}

export type LiveType = {
  _id?: string;
  title: string;
  description?: string;
  instructorId: string;
  createUserId?: string;
  status?: 'scheduled' | 'live' | 'ended' | 'paused';
  startTime: string | Date;
  endTime: string | Date;
  liveStartTime?: string | Date;
  liveEndTime?: string | Date;
  createTime?: string | Date;
  liveDataId?: string;
  roomToken?: string;
  chatEnabled?: boolean;
  maxViewerCount?: number;
  recordEnabled?: boolean;
  recordUrl?: string;
}

export function useSocketIo({
    id,
    userInfo,
    liveDetail,
    getDetail,
    streamControl,
  }: {
    id: string | undefined,
    userInfo?: UserType,
    liveDetail?: (LiveType & {duration?: string}) | null,
    getDetail: () => void,
    streamControl: UseMediaStreamType
  }) {
  const socketio = useRef<Socket | null>(null)
  const [liveRoomInfo, setLiveRoomInfo] = useState<LiveRoomInfo>({})
  const {
      setSendTransport,
      setRecvTransport,
      microphoneTrack,
      targetMicrophone,
      targetShareScreen,
      targetCamera,
      addConsumer,
      removeConsumer,
      hasRemoteStreamTracks,
      hasCameraStreamTracks,
      resetStreamState,
      resetControlState,
      controlState,
      removeAllConsumer,
      removeAllProducers,
      setMediasoupDevice,
    } = useMediasoup({
      streamControl
    })

  const {
    remoteStream,
    microStream,
    cameraStream,
  } = streamControl

  function getEnvSocketHost(): string {
    // console
    if (process.env.SOCKETIO_HOST) {
      return process.env.SOCKETIO_HOST;
    }
    // web
    if (process.env.NEXT_PUBLIC_SOCKETIO_HOST) {
      return process.env.NEXT_PUBLIC_SOCKETIO_HOST;
    }
    throw new Error('SOCKETIO_HOST not defined')
  }

  const ioConnect = async () => {
    if(!id) {
      return
    }
    socketio.current = io(`${getEnvSocketHost()}/ws/live`, {
      query: {
        roomId: id
      },
      transports: ['websocket', 'polling']
    })
    const socket = socketio.current

    socket.on('connected', () => {
      let user = {
        ...userInfo,
        role: userInfo?.roleInfo?.code,
      }
      if(!userInfo?._id) {
        const id = generateUUID()
        user = {
          _id: id,
          username: '游客',
          role: 'unknown'
        }
      }
      socket.emit('recordUser', ({
        id: user?._id,
        username: user?.username,
        role: user?.roleInfo?.code
      }))
    })
    socket.on('liveRoomInfo', (data) => {
      setLiveRoomInfo(pre => ({
        ...pre,
        ...data
      }))
    })
    const device = new DeviceFn()
    const routerRtpCapabilities = await getRouterRtpCapabilities(socket)
    await device.load(routerRtpCapabilities)
    setMediasoupDevice(device)
    // 创建发送report
    const sendTransportInfo = await getReport(socket, 'send') as TransportOptions
    const sendTransport: Transport = device.createSendTransport(sendTransportInfo)
    setSendTransport(sendTransport)
    // 创建接收report
    const recvTransportInfo = await getReport(socket, 'recv') as TransportOptions
    const recvTransport: Transport = device.createRecvTransport(recvTransportInfo)
    setRecvTransport(recvTransport)
    sendTransport.on('connect', ({ dtlsParameters }: {dtlsParameters: DtlsParameters}, cb: () => void) => {
      socket.emit('transportConnected', { transportId: sendTransport.id, dtlsParameters, rtpCapabilities: device.rtpCapabilities }, cb);
    })
    recvTransport.on('connect', ({ dtlsParameters }: { dtlsParameters: DtlsParameters }, cb: () => void) => {
      socket.emit('transportConnected', { recvTransportId: recvTransport.id, dtlsParameters }, cb);
    })
    sendTransport.on('produce', ({ kind, rtpParameters, appData }, cb, errcb) => {
      requestWs<{ id: string }>(socket, 'produce', {
        transportId: sendTransport.id,
        kind,
        rtpParameters,
        appData,
        rtpCapabilities: device.rtpCapabilities,
      })
        .then(({ id }) => cb({ id }))
        .catch((error: Error) => {
          console.error('[live] produce failed:', error.message)
          // 让上层 produce() 的 Promise 正常失败，而不是永久挂起
          errcb?.(error)
        })
      resetControlState({
        type: (appData.type as string).split('-')[0] + 'State' as ControlStateNamesType,
        stateType: true
      })
    })

    const addTrackToStream = async ({producerId, appData}: {
      producerId: string, appData: {
        type: ProducerTypes
      }
    }) => {
      try {
        const track = await parseConsumer(producerId, appData)
        if (track) {
          let stream
          if (appData.type === 'microphone') {
            stream = microStream
          }
          if (appData.type?.startsWith('screen')) {
            stream = remoteStream
          }
          if(appData.type === 'camera') {
            stream = cameraStream
          }
          stream?.current?.addTrack(track)
          resetStreamState(appData.type)
        }
      } catch (error) {
        console.error('[live] consume failed:', producerId, appData?.type, error)
      }
    }
    
    socket.on('newProduce', addTrackToStream)
    
    const parseConsumer = async (producerId: string, appData: {type: ProducerTypes}) => {
      const consumer = await getConsumer(socket, producerId, device.rtpCapabilities);
      if (!recvTransport || !consumer) return;
      const localConsumer = await recvTransport.consume(consumer);
      addConsumer(producerId, {
        consumer: localConsumer, 
        type: appData.type
      })
      return localConsumer.track
    }
    socket.on('producerClosed', async ({producerId}) => {
      if(producerId) {
        await removeConsumer(producerId)
      } else {
        removeAllConsumer()
      }
    })

    socket.on('liveEnded', async () => {
      removeAllConsumer()
      await sendTransport.close()
      await recvTransport.close()
      // socket.disconnect()
      getDetail()
    })

    const produceReadyFn = () => {
      let timer: null | NodeJS.Timeout = null
      return () => {
        if(timer) {
          clearTimeout(timer)
        }
        timer = setTimeout(async () => {
          const { produces } = await getProduces(socket)
          produces.forEach(async item => {
            if(item) {
              const producerId = item?.producer?.id
              if(item.type) {
                addTrackToStream({
                  producerId,
                  appData: {
                    type: item.type,
                  }
                })
              }
            }
          })
        }, 500)
      }
    }

    if(liveDetail?.status === 'live' && userInfo?._id !== liveDetail.instructorId) {
      const getProduce = produceReadyFn()
      getProduce()
    }
  }

  function closeCurrentLive() {
    removeAllProducers()
    socketio.current?.emit('closeLive')
  }

  useEffect(() => {
    ioConnect()
    return () => {
      socketio.current?.disconnect()
    }
  }, [id])

  return {
    liveRoomInfo,
    microphoneTrack,
    hasRemoteStreamTracks,
    socketIo: socketio.current,
    targetMicrophone,
    targetShareScreen,
    targetCamera,
    hasCameraStreamTracks,
    controlState,
    closeCurrentLive,
  }
}

export function getRouterRtpCapabilities<T extends {routerRtpCapabilities: RtpCapabilities}>(socket: Socket): Promise<T> {
  return requestWs(socket, 'getRtpCapabilities')
}

export function getReport(socket: Socket, direction: 'send' | 'recv') {
  return requestWs(socket, 'getReport', {direction})
}

export function getProduces(socket: Socket): Promise<{produces: {producer: Producer, type: ProducerTypes}[]}> {
  return requestWs(socket, 'getProduces')
}

export function getConsumer(socket: Socket, producerId: string, rtpCapabilities?: RtpCapabilities): Promise<Consumer<AppData>> {
  return requestWs(socket, 'getConsumer', {producerId, rtpCapabilities})
}

/** 服务端统一 ack 信封（见 server/src/servers/websocket/ws-ack.ts） */
export type WsAck<T = unknown> = {
  success: boolean
  data?: T
  error?: string
  code?: string
}

export class WsRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
    this.name = 'WsRequestError'
  }
}

const DEFAULT_ACK_TIMEOUT = 10_000

function isAckEnvelope(value: unknown): value is WsAck {
  return typeof value === 'object' && value !== null && 'success' in value
}

/**
 * 等信令连接就绪，之后才开始 ack 计时。
 *
 * `ioConnect()` 在 `io()` 之后紧接着发信令，此刻 socket 多半还没连上。旧实现从 emit 那一刻就起
 * 10s 计时，transport 握手与重连退避会把预算全吃光，报出误导性的「xxx 响应超时」——服务端其实
 * 没收到这个请求，排障方向会被整个带偏（曾据此去查 mediasoup）。
 *
 * 只等不判死：首次 `connect_error` 后 socket.io 仍会自行退避重连并可能成功，所以不能拿它当终态
 * reject（那会砍掉本来会成功的重试）。这里记录最后一次失败原因，超时才连带原因一起抛。
 */
function waitForConnect(socket: Socket, timeoutMs: number): Promise<void> {
  if (socket.connected) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    let lastError = ''
    const cleanup = () => {
      clearTimeout(timer)
      socket.off('connect', onConnect)
      socket.off('connect_error', onConnectError)
    }
    function onConnect() {
      cleanup()
      resolve()
    }
    function onConnectError(err: unknown) {
      lastError = err instanceof Error ? err.message : String(err)
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new WsRequestError(
        `信令连接未建立：${Math.round(timeoutMs / 1000)}s 内未完成 connect${lastError ? `（最后一次失败：${lastError}）` : ''}`,
        'NOT_CONNECTED',
      ))
    }, timeoutMs)
    socket.once('connect', onConnect)
    socket.on('connect_error', onConnectError)
  })
}

/**
 * 发起一次带 ack 的请求：
 * 1. 先等连接就绪（见 waitForConnect），再开始 ack 计时
 * 2. 解包服务端信封，成功返回 data，失败抛出 WsRequestError
 * 3. 超时兜底，避免服务端未回调时 Promise 永久挂起
 */
export function requestWs<T>(
  socket: Socket,
  event: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: Record<string, any>,
  timeoutMs = DEFAULT_ACK_TIMEOUT,
): Promise<T> {
  return waitForConnect(socket, timeoutMs).then(() => new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      fn()
    }
    const timer = setTimeout(() => {
      finish(() => reject(new WsRequestError(`${event} 响应超时`, 'TIMEOUT')))
    }, timeoutMs)

    socket.emit(event, data, (ack: unknown) => {
      // socket.io 的重试队列与 _clearAcks 会把 Error 作为首个实参回调（连接断开、重试耗尽）。
      // 旧实现把它当裸数据 resolve，调用方拿到一个 Error 对象而不是异常，故障被推迟到 device.load
      if (ack instanceof Error) {
        finish(() => reject(new WsRequestError(`${event} 请求未送达：${ack.message}`, 'NOT_DELIVERED')))
        return
      }
      finish(() => {
        if (isAckEnvelope(ack)) {
          if (!ack.success) {
            reject(new WsRequestError(ack.error ?? `${event} 请求失败`, ack.code))
            return
          }
          resolve(ack.data as T)
          return
        }
        resolve(ack as T)
      })
    })
  }))
}

