Pod::Spec.new do |s|
  s.name = 'NowPush'
  s.version = '0.3.0'
  s.homepage = 'https://github.com/madreir/kivri'
  s.summary = 'Signed, resumable updates for React Native'
  s.author = 'Kivri'
  s.license = { :type => 'MIT', :file => 'LICENSE' }
  s.source = { :http => "#{s.homepage}/releases/download/v#{s.version}/kivri-react-native-sdk-#{s.version}.tgz" }
  s.platform = :ios, '15.1'
  s.source_files = 'ios/*.{h,m}'
  s.private_header_files = 'ios/NowPushAssembly.h', 'ios/NowPushLaunch.h', 'ios/NowPushPatch.h'
  s.dependency 'React-Core'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.frameworks = 'Security'
  s.libraries = 'bz2'
end
