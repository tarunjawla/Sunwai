import { locationRequest } from './location-request.js';

describe('location requests', () => {
  it.each([
    'Just take my location',
    'Use my coordinates',
    'please use my current location',
    'मेरी current location use करें',
    'मेरे coordinates ले लो',
    'लोकेशन ले लीजिए',
    'मेरी जगह ले लो',
    'GPS से जगह ले लो',
    'location share kar lo, use it',
  ])('takes the GPS for "%s"', (said) => expect(locationRequest(said)).toBe('gps'));

  it.each([
    'I would like to pinpoint it on the map',
    'Open the map, I will drag the pin',
    'मैप खोलो',
    'नक्शे पर पिन लगाना है',
    'मुझे नक्शा दिखाइए',
  ])('opens the map for "%s"', (said) => expect(locationRequest(said)).toBe('map'));

  it.each([
    'my location is near the temple',
    'सड़क पर गड्ढा है, मंदिर के पास',
    'The location is Malviya Nagar, Jaipur',
    'हाँ सही है',
    '9876543210',
  ])('leaves "%s" to the conversation', (said) => expect(locationRequest(said)).toBeNull());
});
