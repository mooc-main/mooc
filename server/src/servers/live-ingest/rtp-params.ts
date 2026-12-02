import type { RtpParameters } from 'mediasoup/types'

/**
 * PT/SSRC 由我方钉死，ffmpeg 按声明推送（计划 247 §4 实测改判，不走「解析 SDP」）：
 * -f rtp muxer 每输出仅 1 条流、-sdp_file 无 a=ssrc 行、fmtp 不含 profile-level-id。
 */
export const VIDEO_PAYLOAD_TYPE = 96
export const AUDIO_PAYLOAD_TYPE = 111
export const VIDEO_SSRC = 1500000001
export const AUDIO_SSRC = 1500000002

/**
 * 与 mediasoup/manager.ts MEDIA_CODECS 对齐（strict 匹配三要素）：
 * packetization-mode=1 + profile-level-id=4d0032（main@5.0，实测 -profile:v main
 * -level:v 5.0 输出 SPS 674d4032，isSameProfile 通过）+ level-asymmetry-allowed=1。
 */
export const H264_PROFILE_LEVEL_ID = '4d0032'

const H264_CLOCK_RATE = 90000
const OPUS_CLOCK_RATE = 48000

/**
 * 视频轨：headerExtensions 留空 —— ffmpeg 发包不带 mid/audio-level/abs-send-time，
 * PlainTransport 侧按 router capability 自动映射即可；rtcp.cname 会被 mediasoup 覆盖，仅为形状完整。
 */
export function buildVideoRtpParameters(cname: string): RtpParameters {
  return {
    codecs: [
      {
        mimeType: 'video/h264',
        payloadType: VIDEO_PAYLOAD_TYPE,
        clockRate: H264_CLOCK_RATE,
        parameters: {
          'packetization-mode': 1,
          'profile-level-id': H264_PROFILE_LEVEL_ID,
          'level-asymmetry-allowed': 1,
        },
      },
    ],
    headerExtensions: [],
    encodings: [{ ssrc: VIDEO_SSRC }],
    rtcp: { cname },
  }
}

/**
 * 音频轨：channels 必须显式写 2 —— validateRtpParameters 对 audio 缺省静默补 1，
 * 与 router capability（opus channels:2）在 ortc.matchCodecs 不等 → UnsupportedError。
 */
export function buildAudioRtpParameters(cname: string): RtpParameters {
  return {
    codecs: [
      {
        mimeType: 'audio/opus',
        payloadType: AUDIO_PAYLOAD_TYPE,
        clockRate: OPUS_CLOCK_RATE,
        channels: 2,
        parameters: {},
      },
    ],
    headerExtensions: [],
    encodings: [{ ssrc: AUDIO_SSRC }],
    rtcp: { cname },
  }
}
