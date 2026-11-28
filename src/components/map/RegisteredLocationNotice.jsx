import { Link } from 'react-router-dom';

export default function RegisteredLocationNotice({ hasLocation, municipality = '' }) {
  return hasLocation ? (
    <p className="registered-location-notice">
      {municipality
        ? `Defaulting to your saved location (${municipality}). Farmers are sorted nearest to farthest using straight-line distance.`
        : 'Your saved profile location is used to sort farmers nearest to farthest. Distances are straight-line distances.'}
    </p>
  ) : (
    <div className="registered-location-notice" role="status">
      <strong>Location not set</strong>
      <p>Add your location to your profile to default to your municipality and see exact distances to farmers.</p>
      <Link to="/profile">Update profile location</Link>
    </div>
  );
}
