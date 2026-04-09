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
export function getAisPoints(timeStamp) {
  return request({
    url: '/ais/points',
    method: 'get',
    params
  });
}

//搜索传播信息
export function searchShipInfo(mmsi_or_name) {
  return request({
    url: `/ships/${mmsi_or_name}`,
    method: 'get',
  });
}