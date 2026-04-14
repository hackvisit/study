import request from './request';

/**
 * 获取 AIS 点数据
 * @param {Object} params
 * @param {string} params.startTime - ISO 时间
 * @param {string} params.endTime - ISO 时间
 * @param {string} [params.mmsi]
 * @param {string} [params.bbox] - minLon,minLat,maxLon,maxLat
 * @param {number} [params.limit]
 * @param {string} [params.cursor]
 */
export function getAisPoints(timestamp) {
  return request({
    url: '/trips/points',
    method: 'get',
    params: {
      timestamp
    }
  });
}

//搜索传播信息
export function searchShipInfo(mmsi_or_name) {
  return request({
    url: `/ships/${mmsi_or_name}`,
    method: 'get',
  });
}

export function getStartEndTime() {
  return request({
    url: '/trips/start-end-time',
    method: 'get',
  });
}

export function predictShipTrajectory(mmsi, start_time, end_time) {
  return request({
    url: '/trips/predict',
    method: 'get',
    params: {
      mmsi,
      start_time,
      end_time
    }
  });
}

export function getTripFile(source_file){
  return request({
    url: '/trips/get-trip-file',
    method: 'get',
    params: {
      source_file
    }
  });
}

export function getTripList(mmsi){
  return request({
    url: '/trips/get-ship-trip-by-mmsi',
    method: 'get',
    params: {
      mmsi
    }
  });
}

export function getShipInfoByTime(timestamp,mmsi){
  return request({
    url: '/trips/point-by-time-with-tolerance',
    method: 'get',
    params: {
      timestamp,
      mmsi
    }
  });
}