from flask import Flask, jsonify, request, render_template
from database import init_db, get_db_connection
import uuid
import datetime

app = Flask(__name__)

# Initialize DB on startup
init_db()

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/stations', methods=['GET'])
def get_stations():
    conn = get_db_connection()
    stations = conn.execute('SELECT * FROM stations').fetchall()
    conn.close()
    return jsonify([dict(ix) for ix in stations])

@app.route('/api/stations/<int:id>', methods=['GET'])
def get_station(id):
    conn = get_db_connection()
    station = conn.execute('SELECT * FROM stations WHERE id = ?', (id,)).fetchone()
    conn.close()
    if station is None:
        return jsonify({'error': 'Station not found'}), 404
    return jsonify(dict(station))

@app.route('/api/book', methods=['POST'])
def book_slot():
    data = request.json
    station_id = data.get('station_id')
    vehicle_number = data.get('vehicle_number')
    name = data.get('name')
    charger_preference = data.get('charger_preference')
    time_slot = data.get('time_slot')

    conn = get_db_connection()
    station = conn.execute('SELECT * FROM stations WHERE id = ?', (station_id,)).fetchone()
    
    if not station or station['available_slots'] <= 0:
        conn.close()
        return jsonify({'error': 'No slots available or invalid station'}), 400

    booking_id = 'BKG' + str(uuid.uuid4())[:8].upper()
    
    conn.execute('''
        INSERT INTO bookings (booking_id, station_id, vehicle_number, name, charger_preference, time_slot)
        VALUES (?, ?, ?, ?, ?, ?)
    ''', (booking_id, station_id, vehicle_number, name, charger_preference, time_slot))
    
    conn.execute('UPDATE stations SET available_slots = available_slots - 1 WHERE id = ?', (station_id,))
    
    # Auto-upsert User
    conn.execute('''
        INSERT INTO users (vehicle_number, name)
        VALUES (?, ?)
        ON CONFLICT(vehicle_number) DO UPDATE SET name=excluded.name
    ''', (vehicle_number, name))
    
    conn.commit()
    conn.close()
    
    return jsonify({'message': 'Booking successful', 'booking_id': booking_id}), 201

@app.route('/api/users/<vehicle_number>', methods=['GET'])
def get_user(vehicle_number):
    conn = get_db_connection()
    user = conn.execute('SELECT * FROM users WHERE vehicle_number = ?', (vehicle_number,)).fetchone()
    conn.close()
    if user:
        return jsonify(dict(user))
    return jsonify({}), 404

@app.route('/api/users/update', methods=['POST'])
def update_user():
    data = request.json
    vehicle_number = data.get('vehicle_number')
    name = data.get('name')
    current_battery = data.get('current_battery')
    max_range = data.get('max_range')
    
    if not vehicle_number or not name:
        return jsonify({'error': 'Vehicle number and name are required'}), 400
        
    conn = get_db_connection()
    conn.execute('''
        INSERT INTO users (vehicle_number, name, current_battery, max_range)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(vehicle_number) DO UPDATE SET 
            name=excluded.name,
            current_battery=excluded.current_battery,
            max_range=excluded.max_range
    ''', (vehicle_number, name, current_battery, max_range))
    conn.commit()
    conn.close()
    
    return jsonify({'message': 'User updated successfully'}), 200

@app.route('/api/bookings/<vehicle_number>', methods=['GET'])
def get_bookings(vehicle_number):
    conn = get_db_connection()
    bookings = conn.execute('''
        SELECT b.*, s.name as station_name 
        FROM bookings b 
        JOIN stations s ON b.station_id = s.id 
        WHERE b.vehicle_number = ?
    ''', (vehicle_number,)).fetchall()
    conn.close()
    return jsonify([dict(ix) for ix in bookings])

@app.route('/api/bookings/<booking_id>', methods=['DELETE'])
def cancel_booking(booking_id):
    conn = get_db_connection()
    booking = conn.execute('SELECT * FROM bookings WHERE booking_id = ?', (booking_id,)).fetchone()
    
    if not booking or booking['status'] != 'Upcoming':
        conn.close()
        return jsonify({'error': 'Invalid booking or already processed'}), 400
        
    conn.execute("UPDATE bookings SET status = 'Cancelled' WHERE booking_id = ?", (booking_id,))
    conn.execute('UPDATE stations SET available_slots = available_slots + 1 WHERE id = ?', (booking['station_id'],))
    
    conn.commit()
    conn.close()
    return jsonify({'message': 'Booking cancelled successfully'})

@app.route('/api/price/<int:station_id>', methods=['GET'])
def get_price(station_id):
    # Dynamic pricing: higher during peak hours 5-9pm (17:00 - 21:00)
    current_hour = datetime.datetime.now().hour
    base_price = 15.0 # per kWh
    
    if 17 <= current_hour < 21:
        price = base_price * 1.5
    else:
        price = base_price
        
    return jsonify({'station_id': station_id, 'price': price, 'peak': 17 <= current_hour < 21})

@app.route('/api/admin/stations', methods=['POST'])
def admin_add_station():
    data = request.json
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('''
        INSERT INTO stations (name, lat, lng, total_slots, available_slots, charger_types, arrival_rate, service_rate)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ''', (data['name'], data['lat'], data['lng'], data['total_slots'], data['total_slots'], data['charger_types'], 2.0, 3.0))
    conn.commit()
    conn.close()
    return jsonify({'message': 'Station added'}), 201

@app.route('/api/admin/stations/<int:id>/toggle', methods=['POST'])
def admin_toggle_station(id):
    conn = get_db_connection()
    conn.execute('UPDATE stations SET is_active = NOT is_active WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    return jsonify({'message': 'Station toggled'}), 200

@app.route('/api/admin/stats', methods=['GET'])
def admin_stats():
    conn = get_db_connection()
    stats = conn.execute('''
        SELECT s.name, COUNT(b.id) as booking_count 
        FROM stations s 
        LEFT JOIN bookings b ON s.id = b.station_id 
        GROUP BY s.id
    ''').fetchall()
    conn.close()
    return jsonify([dict(ix) for ix in stats])

if __name__ == '__main__':
    app.run(debug=True, port=5000)
