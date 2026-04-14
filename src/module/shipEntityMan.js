import {
    Cartesian2,
    Cartesian3,
    CallbackProperty,
    Color,
    JulianDate,
    Math as CesiumMath,
    SampledPositionProperty,
    TimeInterval,
    DistanceDisplayCondition,
    VerticalOrigin,
    TimeIntervalCollection,
    ConstantProperty
} from 'cesium';

// 相机高度低于该值时，切换为“长三角形”船舶符号
const SHIP_DETAIL_HEIGHT = 200000;
// 简单的长三角形 SVG（朝上），用于近景显示
const SHIP_TRIANGLE_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 128">
  <polygon points="32,4 56,124 32,108 8,124" fill="#ffd400" stroke="#111" stroke-width="4"/>
</svg>
`)}`;

/**
 * 船舶实体管理器
 * - 以 mmsi 作为唯一编号管理实体
 * - 支持逐点/批量更新 AIS 点
 * - 支持按当前时间动态绘制指定船舶航迹
 */
export default class ShipEntityMan {
    constructor(viewer, options = {}) {
        if (!viewer) {
            throw new Error('ShipEntityMan: viewer 不能为空');
        }

        this.viewer = viewer;
        this.options = {
            iconScale: 0.01,
            iconFillStyle: '#00ffff',
            iconStrokeStyle: '#ffffff',
            iconStrokeWidth: 1,
            defaultTrackWidth: 1,
            colorAlpha: 0.75,
            ...options
        };

        // mmsi -> ShipRecord
        this.shipMap = new Map();
        // mmsi -> TripRecord
        this.tripMap = new Map();
        // mmsi -> Color
        this.colorMap = new Map();
    }

    /**
     * 批量上报 AIS 点
     * point 结构示例：
     * {
     *   mmsi: '205097000',
     *   longitude: 121.5,
     *   latitude: 31.2,
     *   cog: 90,
     *   time: 1713000000000 // 或 Date/ISO 字符串
     * }
     */
    upsertPoints(points = []) {
        if (!Array.isArray(points) || points.length === 0) {
            return;
        }

        // 先按 mmsi 分组，再按时间升序，保证采样添加顺序正确
        const grouped = new Map();
        points.forEach((p) => {
            if (!p?.mmsi) {
                return;
            }
            if (!grouped.has(p.mmsi)) {
                grouped.set(p.mmsi, []);
            }
            grouped.get(p.mmsi).push(p);
        });

        grouped.forEach((rows, mmsi) => {
            rows.forEach((row) => this.upsertPoint(mmsi, row));
            this._refreshAvailability(mmsi);
        });
    }

    /**
     * 上报单个 AIS 点
     */
    upsertPoint(mmsi, point) {
        //将AIS点转换为管理器点
        const parsed = this._parsePoint(mmsi, point);
        if (!parsed) {
            return false;
        }
        //确保船舶实体存在
        const ship = this._ensureShip(parsed.mmsi);

        // 去重：同一毫秒时间戳只保留一次
        if (ship.usedTimeMs.has(parsed.timeMs)) {
            return false;
        }
        //把当前时间戳登记到 Set，用于后续去重
        ship.usedTimeMs.add(parsed.timeMs);
        ship.sampledPosition.addSample(parsed.time, parsed.position);
        //把当前时间登记到数组，用于后续轨迹渲染
        ship.trackTimes.push(parsed.time.clone());
        ship.trackPositions.push(parsed.position);
        //把当前航向登记到数组，用于后续轨迹渲染
        ship.trackCogs.push(parsed.cog);

        return true;
    }

    /**
     * 创建并渲染一条轨迹，并纳入 tripMap 维护
     * @param {Array} tripPoints 轨迹点数组（至少包含 mmsi、longitude、latitude）
     */
    createTrip(tripPoints = []) {
        if (!Array.isArray(tripPoints) || tripPoints.length === 0) {
            return false;
        }

        const parsedList = tripPoints
            .map((p) => {
                const mmsi = String(p?.mmsi || '').trim();
                const longitude = Number(p?.longitude);
                const latitude = Number(p?.latitude);

                const coordValid = Number.isFinite(longitude)
                    && Number.isFinite(latitude)
                    && longitude >= -180
                    && longitude <= 180
                    && latitude >= -90
                    && latitude <= 90;

                if (!mmsi || !coordValid) {
                    return null;
                }

                return {
                    mmsi,
                    position: Cartesian3.fromDegrees(longitude, latitude, 0)
                };
            })
            .filter(Boolean);

        if (parsedList.length < 2) {
            return false;
        }

        const mmsi = parsedList[0].mmsi;
        if (!parsedList.every((p) => p.mmsi === mmsi)) {
            return false;
        }

        // 同 mmsi 只保留一条轨迹，先删除旧轨迹
        this.removeTrip(mmsi);

        const color = this._getTrackColor(mmsi);
        const positions = parsedList.map((p) => p.position);

        const entity = this.viewer.entities.add({
            id: `trip-${mmsi}`,
            name: `Trip ${mmsi}`,
            polyline: {
                positions,
                width: this.options.defaultTrackWidth,
                material: color
            }
        });

        this.tripMap.set(mmsi, {
            mmsi,
            positions,
            entity
        });

        return true;
    }

    /**
     * 聚焦到指定 mmsi 的轨迹
     */
    flyToTrip(mmsi, options = { duration: 1.5 }) {
        const key = String(mmsi || '').trim();
        if (!key) {
            return Promise.resolve(false);
        }

        const trip = this.tripMap.get(key);
        if (!trip?.entity) {
            return Promise.resolve(false);
        }

        return this.viewer.flyTo(trip.entity, options);
    }

    /**
     * 删除指定 mmsi 轨迹并回收资源
     */
    removeTrip(mmsi) {
        const key = String(mmsi || '').trim();
        if (!key) {
            return false;
        }

        const trip = this.tripMap.get(key);
        if (!trip) {
            return false;
        }

        this.viewer.entities.remove(trip.entity);
        this.tripMap.delete(key);
        return true;
    }

    /**
     * 删除某条船
     */
    removeShip(mmsi) {
        const ship = this.shipMap.get(mmsi);
        if (!ship) {
            return false;
        }

        this.viewer.entities.remove(ship.entity);
        this.shipMap.delete(mmsi);
        return true;
    }

    /**
     * 清空全部船舶与轨迹
     */
    clear() {
        this.shipMap.forEach((ship) => {
            this.viewer.entities.remove(ship.entity);
        });
        this.shipMap.clear();

        this.tripMap.forEach((trip) => {
            this.viewer.entities.remove(trip.entity);
        });
        this.tripMap.clear();
    }

    hasShip(mmsi) {
        return this.shipMap.has(mmsi);
    }

    getEntity(mmsi) {
        return this.shipMap.get(mmsi)?.entity;
    }

    getAllEntities() {
        return [...this.shipMap.values()].map((s) => s.entity);
    }

    /**
     * 让视角飞到全部船舶
     */
    flyToAll(options = { duration: 1.5 }) {
        const list = this.getAllEntities();
        if (list.length === 0) {
            return Promise.resolve();
        }
        return this.viewer.flyTo(list, options);
    }

    _ensureShip(mmsi) {
        if (this.shipMap.has(mmsi)) {
            return this.shipMap.get(mmsi);
        }

        const color = this._getTrackColor(mmsi);
        //Cesium 的时间采样位置容器，用于“位置随时间变化”。
        const sampledPosition = new SampledPositionProperty();

        const ship = {
            mmsi,
            color,
            sampledPosition,
            usedTimeMs: new Set(),
            trackTimes: [],
            trackPositions: [],
            trackCogs: [],
            dynamicTrackPositions: null,
            dynamicRotation: null,
            entity: null
        };
//new CallbackProperty(() => { ... }, false) 是 Cesium 的“动态属性”。
        //动态轨迹位置
        ship.dynamicTrackPositions = new CallbackProperty(() => {
            const now = this.viewer.clock.currentTime;
            let right = -1;
            for (let i = 0; i < ship.trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(ship.trackTimes[i], now)) {
                    right = i;
                } else {
                    break;
                }
            }
            if (right < 1) {
                return [];
            }
            return ship.trackPositions.slice(0, right + 1);
        }, false);

        //动态旋转
        ship.dynamicRotation = new CallbackProperty(() => {
            const now = this.viewer.clock.currentTime;
            let idx = -1;
            for (let i = 0; i < ship.trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(ship.trackTimes[i], now)) {
                    idx = i;
                } else {
                    break;
                }
            }
            if (idx < 0) {
                return 0;
            }
            return CesiumMath.toRadians(ship.trackCogs[idx] || 0);
        }, false);

        ship.entity = this.viewer.entities.add({
            id: `ship-${mmsi}`,
            name: `MMSI ${mmsi}`,
            properties: {
                mmsi: new ConstantProperty(String(mmsi))
            },
            position: sampledPosition,
            // 远景：点符号
            point: {
                pixelSize: 6,
                color: Color.YELLOW,
                distanceDisplayCondition: new DistanceDisplayCondition(SHIP_DETAIL_HEIGHT, Number.MAX_VALUE)
            },
            // 近景：长三角形船舶图标（跟随 orientation 旋转）
            billboard: {
                image: SHIP_TRIANGLE_SVG,
                scale: this.options.iconScale,//符号缩放比例
                rotation: ship.dynamicRotation,
                alignedAxis: Cartesian3.UNIT_Z,//对齐轴
                color: Color.YELLOW,
                verticalOrigin: VerticalOrigin.CENTER,//垂直对齐方式
                distanceDisplayCondition: new DistanceDisplayCondition(0, SHIP_DETAIL_HEIGHT),//距离显示条件
                pixelOffset: new Cartesian2(0, 0)//像素偏移
            }
        });

        this.shipMap.set(mmsi, ship);

        return ship;
    }

    _refreshAvailability(mmsi) {
        const ship = this.shipMap.get(mmsi);
        if (!ship || ship.trackTimes.length < 2) {
            return;
        }

        const first = ship.trackTimes[0];
        const last = ship.trackTimes[ship.trackTimes.length - 1];
        //如果开始时间大于结束时间，直接返回
        if (!first || !last || JulianDate.greaterThan(first, last)) {
            return;
        }
        //availability 是 Cesium Entity 的时间可见控制属性。
        ship.entity.availability = new TimeIntervalCollection([
            new TimeInterval({
                start: first,
                stop: last
            })
        ]);
    }
//将AIS点转换为管理器点，返回管理器点对象
    _parsePoint(mmsi, point) {
        const shipMmsi = String(mmsi || point?.mmsi || '').trim();
        if (!shipMmsi) {
            return null;
        }

        const longitude = Number(point?.longitude);
        const latitude = Number(point?.latitude);
        const cog = Number.isFinite(Number(point?.cog)) ? Number(point?.cog) : 0;

        const coordValid = Number.isFinite(longitude)
            && Number.isFinite(latitude)
            && longitude >= -180
            && longitude <= 180
            && latitude >= -90
            && latitude <= 90;
        if (!coordValid) {
            return null;
        }
        //将时间字符串转换为时间戳
        const timeMs = this._toTimeMs(point?.time);
        if (!Number.isFinite(timeMs)) {
            return null;
        }

        //将时间戳转换为日期对象
        const date = new Date(timeMs);
        //将日期对象转换为JulianDate对象
        const time = JulianDate.fromDate(date);
        //将经纬度转换为笛卡尔坐标
        const position = Cartesian3.fromDegrees(longitude, latitude, 0);
        //如果笛卡尔坐标不是有效的，返回null
        if (![position.x, position.y, position.z].every(Number.isFinite)) {
            return null;
        }

        //返回管理器点对象
        return {
            mmsi: shipMmsi,
            longitude,
            latitude,
            cog,
            timeMs,
            time,
            position
        };
    }

    //将时间字符串转换为时间戳
    _toTimeMs(value) {
        //如果value是时间戳，直接返回
        if (typeof value === 'number') {
            return value;
        }
        //如果value是日期对象，调用getTime()方法返回时间戳
        if (value instanceof Date) {
            return value.getTime();
        }
        //如果value是字符串，调用normalize()方法返回时间戳
        if (typeof value === 'string') {
            // 兼容 "YYYY-MM-DD HH:mm:ss"
            const normalized = value.includes('T') ? value : value.replace(' ', 'T');
            const d = new Date(normalized.endsWith('Z') ? normalized : `${normalized}Z`);
            return d.getTime();
        }
        //如果value是其他类型，返回NaN
        return Number.NaN;
    }

    //获取船舶轨迹颜色
    _getTrackColor(mmsi) {
        if (!this.colorMap.has(mmsi)) {
            //cesium的API生成随机颜色
            this.colorMap.set(mmsi, Color.fromRandom({ alpha: this.options.colorAlpha }));
        }
        return this.colorMap.get(mmsi);
    }
}
